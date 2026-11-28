// speechService — LUNA's single entry point for speaking.
// Routes text to the best available engine:
//   1. "gemini"  — server-side Gemini TTS (replicated LUNA voice, or prebuilt studio voice)
//   2. "webspeech" — browser SpeechSynthesis (always available fallback)
//
// Design goals:
// - Minimal TTS requests: whole answer synthesized in large sentence-grouped chunks
//   (the free TTS tier allows only ~10 requests/day, so per-sentence requests are banned).
// - Fast time-to-first-audio: chunk 1 starts playing while chunk 2 is still synthesizing.
// - Honest fallbacks: if Gemini TTS fails (quota/network), the user is TOLD that the
//   browser voice is being used — never a silent engine switch.
// - No overlapping queues: a new speak() always cancels the previous one fully.

import { audioService, type LocalKokoroAudioMetrics, type LocalSpeechSegmentTiming } from './audioService';
import { getApiAuthHeaders } from './supabaseClient';
import type { HinglishRoutingStrategy, KokoroDeliveryStyle } from '../utils/hindiPronunciation';
import { speechDiagnostics } from './speechDiagnostics';
import type { LunaVoice, VoiceEmotion } from '../utils/voiceDelivery';

export type SpeechEngine = 'auto' | 'elevenlabs' | 'gemini' | 'offline' | 'webspeech';
export type LocalHindiEngine = 'kokoro' | 'indus-inaya';
export type ElevenLabsModel = 'eleven_v4' | 'eleven_v4_turbo' | 'eleven_flash_v2_5';

export interface SpeakOptions {
  voiceEdition?: LunaVoice;
  emotion?: VoiceEmotion;
  cloudUsageAuthorized?: boolean;
  inayaOnly?: boolean;
  engine?: SpeechEngine;
  fallbackEngine?: 'gemini' | 'offline' | 'webspeech';
  rate?: number;
  pitch?: number;
  voiceURI?: string;
  localHindiEngine?: LocalHindiEngine;
  /** Diagnostic-only escape hatch for listening to a verified Inaya baseline. */
  applyVerifiedHindiCorrections?: boolean;
  /** Quality-lab alternatives; normal LUNA speech keeps the existing Hinglish route. */
  applyRomanizedHindiDictionary?: boolean;
  hinglishRoutingStrategy?: HinglishRoutingStrategy;
  /** Development quality-lab-only test route; never used by normal LUNA speech. */
  forceInayaForTest?: boolean;
  /** Optional in-memory WAV packet capture used only by the Inaya quality lab. */
  onDiagnosticAudioChunk?: (audio: Uint8Array, index: number) => void;
  modelId?: ElevenLabsModel;
  strictProvider?: boolean;
  onRequestStart?: () => void;
  onStart?: () => void;
  onAudioReady?: () => void;
  onSegmentTiming?: (timing: SpeechSegmentTiming) => void;
  onEnd?: () => void;
  onError?: (info: { message: string; failedChunks: number }) => void;
  kokoroVoice?: 'hf_beta' | 'hf_alpha';
  kokoroSpeed?: number;
  kokoroBlendAlpha?: number;
  kokoroDeliveryStyle?: KokoroDeliveryStyle;
  kokoroSentencePause?: number;
  kokoroClausePause?: number;
  onKokoroMetrics?: (metrics: LocalKokoroAudioMetrics) => void;
  onEngineUsed?: (engine: 'elevenlabs' | 'gemini' | 'kokoro' | 'indus' | 'webspeech', reason?: string) => void;
}

/** Text-free per-segment diagnostics. Times are relative to the current speak run. */
export interface SpeechSegmentTiming {
  segment: number;
  provider: 'elevenlabs' | 'gemini' | 'kokoro' | 'indus' | null;
  textReadyMs: number | null;
  requestStartedMs: number | null;
  audioReadyMs: number | null;
  decodeReadyMs: number | null;
  playbackStartedMs: number | null;
  playbackEndedMs: number | null;
  interSegmentGapMs: number | null;
  chunkCount?: number;
  sampleRate?: number;
  workerFirstAudioMs?: number;
  workerSynthesisMs?: number;
  interChunkGapCount?: number;
  maxInterChunkGapMs?: number;
}

interface SynthResult {
  ok: boolean;
  url?: string;
  quotaLimited?: boolean;
  notice?: string;
  reason?: string;
  engine?: 'elevenlabs' | 'gemini';
  /** Resolves when an early-returning provider audio stream has fully drained. */
  streamComplete?: Promise<void>;
}

const GEMINI_CHUNK_CHARS = 1800; // server accepts ≤4500; one request per typical answer
const PLAYBACK_GAP_MS = 40;      // short guard; sentence punctuation carries the natural pause
const STREAM_TTS_BATCH_SENTENCES = 3;
const STREAM_TTS_BATCH_CHARS = 700;
const STREAM_TTS_BATCH_WAIT_MS = 550;

export interface LiveSpeechStream {
  push: (textDelta: string) => void;
  finish: () => void;
}

export class SpeechService {
  private audioEl: HTMLAudioElement | null = null;
  private pendingUrls: Array<string | null | undefined> = []; // undefined is still synthesizing
  private playingIndex = 0;                 // index into playedUrls+pending stream
  private totalChunks = 0;
  private synthesizedUpTo = 0;              // how many chunks have arrived
  private running = false;
  private aborted = false;
  private abortController: AbortController | null = null;
  private currentObjectUrls: string[] = [];
  private preparedAudioByUrl = new Map<string, HTMLAudioElement>();
  private segmentTimingByIndex = new Map<number, SpeechSegmentTiming>();
  private segmentRunStartedAt = 0;
  private lastSegmentPlaybackEndedAt: number | null = null;
  private onSegmentTimingCallback: SpeakOptions['onSegmentTiming'] | null = null;
  private onEndCallback: (() => void) | null = null;
  private onStartCallback: (() => void) | null = null;
  private onErrorCallback: ((info: { message: string; failedChunks: number }) => void) | null = null;
  private onEngineUsedCallback: ((engine: 'elevenlabs' | 'gemini' | 'kokoro' | 'indus' | 'webspeech', reason?: string) => void) | null = null;
  private failedChunks = 0;
  private lastFailureReason = '';
  private quotaLimited = false;
  private fellBackForWholeAnswer = false;
  private isPlayingAudio = false;
  private hasAudiblePlaybackStarted = false;
  private runId = 0;
  private completedRunId: number | null = null;
  private playbackTimer: ReturnType<typeof setTimeout> | null = null;
  private streamBatchTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingTextEndOffsets: Array<number | undefined> = [];
  private onStreamingChunkEnded: (() => boolean) | null = null;
  private onStreamingPlaybackError: (() => boolean) | null = null;
  private geminiAvailable: boolean | null = null;
  private lastProbeAt = 0;
  private lastCleanText = '';
  private streamingInputActive = false;
  private onAudioReadyCallback: (() => void) | null = null;
  private elevenLabsCooldownUntil = 0;
  private elevenLabsCooldownReason = '';
  private elevenLabsQuotaCooldown = false;
  private elevenLabsRequiresConfigurationChange = false;
  private geminiTtsCooldownUntil = 0;
  private geminiTtsCooldownReason = '';
  private geminiTtsQuotaCooldown = false;
  private activeSpeechDiagnosticId: string | null = null;

  private shouldUseLocalFallback(options: SpeakOptions): boolean {
    if (options.engine === 'offline' || options.fallbackEngine === 'offline') return true;
    if (options.fallbackEngine === 'webspeech') return false;
    return this.shouldUseLocalHindi(options) || audioService.hasLocalSpeechVoice();
  }

  private selectedLocalHindiEngine(options: SpeakOptions): LocalHindiEngine {
    return options.localHindiEngine === 'indus-inaya' ? 'indus-inaya' : 'kokoro';
  }

  private selectionBlocker(options: SpeakOptions): string | null {
    if (options.voiceEdition && options.voiceEdition !== 'v2' && !options.cloudUsageAuthorized) {
      return 'Online voice usage is off. In Settings → Select LUNA Voice, allow quota/credit use before previewing or speaking. Text chat remains available.';
    }
    if (options.inayaOnly && !this.shouldUseLocalHindi(options)) return 'Inaya is unavailable in this runtime. Open the dedicated Electron development app. No other voice was substituted.';
    return null;
  }

  private shouldUseLocalHindi(options: SpeakOptions): boolean {
    if (typeof window === 'undefined') return false;
    const engine = this.selectedLocalHindiEngine(options);
    const bridgeAvailable = engine === 'indus-inaya' ? Boolean(window.lunaDesktop?.indus) : Boolean(window.lunaDesktop?.kokoro);
    const mode = new URLSearchParams(window.location?.search || '').get('localHindi');
    const modeSupportsEngine = mode === 'both' || mode === (engine === 'indus-inaya' ? 'indus' : 'kokoro');
    return Boolean(bridgeAvailable && modeSupportsEngine
      && !options.strictProvider
      && options.engine !== 'webspeech'
      && options.fallbackEngine !== 'webspeech');
  }

  constructor() {
    if (typeof window !== 'undefined') {
      // audioService (mic) broadcasts a global stop so LUNA never hears herself
      window.addEventListener('luna:stop-speaking', () => {
        this.stop();
      });
    }
  }

  // ---- public API -----------------------------------------------------------

  public async speak(text: string, options: SpeakOptions = {}): Promise<void> {
    this.stop();
    const blocked = this.selectionBlocker(options);
    if (blocked) { options.onError?.({ message: blocked, failedChunks: 1 }); options.onEnd?.(); return; }
    const runId = this.runId;
    this.startSegmentTiming(options);

    const clean = audioService.sanitizeTextForSpeech(text);
    if (!clean) {
      options.onEnd?.();
      return;
    }
    this.lastCleanText = clean;
    this.activeSpeechDiagnosticId = speechDiagnostics.begin({
      mode: options.forceInayaForTest || options.onDiagnosticAudioChunk ? 'quality-lab' : 'complete',
      requestedEngine: options.engine || 'auto',
      originalText: text,
    });

    this.onStartCallback = options.onStart || null;
    this.onAudioReadyCallback = options.onAudioReady || null;
    this.onEndCallback = options.onEnd || null;
    this.onErrorCallback = options.onError || null;
    this.onEngineUsedCallback = options.onEngineUsed || null;
    this.failedChunks = 0;
    this.lastFailureReason = '';
    this.quotaLimited = false;
    this.fellBackForWholeAnswer = false;
    this.hasAudiblePlaybackStarted = false;
    this.running = true;
    this.aborted = false;
    this.streamingInputActive = false;

    const engine = options.engine || 'auto';

    const localFirst = this.shouldUseLocalHindi(options) && (engine === 'auto' || engine === 'offline');
    if (engine === 'webspeech' || engine === 'offline' || localFirst) {
      const selectedVoice = this.selectedLocalHindiEngine(options) === 'indus-inaya' ? 'Indus Pocket TTS Inaya' : `Kokoro ${options.kokoroVoice || 'hf_beta'}`;
      const reason = engine === 'webspeech'
        ? 'browser voice selected'
        : `local voice selected: ${selectedVoice} for Hindi/Hinglish and the installed Windows voice for English`;
      this.speakViaWebSpeech(clean, options, reason, runId);
      return;
    }

    if (engine === 'gemini' && !options.strictProvider && !(await this.probeGemini())) {
      if (!this.isCurrent(runId)) return;
      this.speakViaWebSpeech(clean, options, 'Gemini server offline', runId);
      return;
    }
    if (!this.isCurrent(runId)) return;

    const chunks = this.chunkTextForGemini(clean);
    this.totalChunks = chunks.length;
    this.pendingUrls = [];
    this.synthesizedUpTo = 0;
    this.playingIndex = 0;
    this.abortController = new AbortController();

    // Pipeline: synthesize chunk 1, play it while chunk 2 synthesizes, etc.
    void this.pipelinedSpeak(chunks, options, runId, this.abortController.signal);
  }

  public stop(): void {
    if (this.activeSpeechDiagnosticId) speechDiagnostics.setStatus(this.activeSpeechDiagnosticId, 'cancelled', 'Speech stopped or replaced before normal completion.');
    this.activeSpeechDiagnosticId = null;
    this.runId++;
    this.aborted = true;
    this.running = false;
    this.streamingInputActive = false;
    if (this.playbackTimer) {
      clearTimeout(this.playbackTimer);
      this.playbackTimer = null;
    }
    if (this.streamBatchTimer) {
      clearTimeout(this.streamBatchTimer);
      this.streamBatchTimer = null;
    }
    this.abortController?.abort();
    this.abortController = null;

    if (this.audioEl) {
      try {
        this.audioEl.pause();
        this.audioEl.src = '';
      } catch {}
      this.audioEl = null;
    }
    this.releaseUrls();
    for (const url of [...this.preparedAudioByUrl.keys()]) this.releasePreparedAudio(url);
    this.pendingUrls = [];
    this.pendingTextEndOffsets = [];
    this.synthesizedUpTo = 0;
    this.playingIndex = 0;
    this.isPlayingAudio = false;
    this.onEndCallback = null;
    this.onStartCallback = null;
    this.onAudioReadyCallback = null;
    this.onErrorCallback = null;
    this.onEngineUsedCallback = null;
    this.onStreamingChunkEnded = null;
    this.onStreamingPlaybackError = null;
    this.onSegmentTimingCallback = null;

    // Also cancel any WebSpeech output
    audioService.stopSpeaking();
  }

  public isSpeaking(): boolean {
    return this.running || audioService.isSpeaking();
  }

  public resetProviderCooldowns(): void {
    this.elevenLabsCooldownUntil = 0;
    this.elevenLabsCooldownReason = '';
    this.elevenLabsQuotaCooldown = false;
    this.elevenLabsRequiresConfigurationChange = false;
    this.geminiTtsCooldownUntil = 0;
    this.geminiTtsCooldownReason = '';
    this.geminiTtsQuotaCooldown = false;
  }

  /** Accepts Gemini text as it arrives and synthesizes complete sentences in order. */
  public beginStreaming(options: SpeakOptions = {}): LiveSpeechStream {
    this.stop();
    const blocked = this.selectionBlocker(options);
    if (blocked) { options.onError?.({ message: blocked, failedChunks: 1 }); options.onEnd?.(); return { push() {}, finish() {} }; }
    const runId = this.runId;
    this.startSegmentTiming(options);
    this.activeSpeechDiagnosticId = speechDiagnostics.begin({
      mode: 'streaming',
      requestedEngine: options.engine || 'auto',
      originalText: '',
    });
    this.onStartCallback = options.onStart || null;
    this.onAudioReadyCallback = options.onAudioReady || null;
    this.onEndCallback = options.onEnd || null;
    this.onErrorCallback = options.onError || null;
    this.onEngineUsedCallback = options.onEngineUsed || null;
    this.failedChunks = 0;
    this.lastFailureReason = '';
    this.quotaLimited = false;
    this.fellBackForWholeAnswer = false;
    this.hasAudiblePlaybackStarted = false;
    this.running = true;
    this.aborted = false;
    this.streamingInputActive = true;
    this.pendingUrls = [];
    this.pendingTextEndOffsets = [];
    this.playingIndex = 0;
    this.synthesizedUpTo = 0;
    this.totalChunks = 0;
    this.isPlayingAudio = false;
    this.abortController = new AbortController();

    let fullText = '';
    let sentenceBuffer = '';
    let inputFinished = false;
    const localFirst = this.shouldUseLocalHindi(options) && (options.engine === 'auto' || options.engine === 'offline');
    let browserMode = options.engine === 'webspeech' || options.engine === 'offline' || localFirst;
    let browserStream: ReturnType<typeof audioService.beginSpeechStream> | null = null;
    let completedSourceOffset = 0;
    let spokenSourceOffset = 0;
    let pendingBatchText = '';
    let pendingBatchSentences = 0;
    let pendingBatchEndOffset = 0;
    let firstGeminiChunkQueued = false;
    let pendingFallbackReason: string | null = null;
    const waitingForEngine: Array<{ text: string; endOffset: number }> = [];
    const synthesisQueue: Array<{ index: number; text: string; endOffset: number }> = [];
    let activeSynthesis = 0;
    let firstGeminiAudioReady = false;
    let firstSpeechRequestStarted = false;
    let geminiAnnounced = false;
    let engineAvailable: boolean | null = browserMode ? false : null;
    const controller = this.abortController;

    const startBrowserStream = (reason: string, sourceOffset = spokenSourceOffset) => {
      if (!this.isCurrent(runId) || browserMode && browserStream) return;
      if (options.strictProvider) {
        this.failedChunks = Math.max(1, this.failedChunks);
        this.lastFailureReason = `${reason}. Your selected voice was kept. Choose another voice in Settings.`;
        controller.abort();
        this.stopGeminiPlaybackOnly();
        this.finish(runId);
        return;
      }
      browserMode = true;
      engineAvailable = false;
      this.streamingInputActive = false;
      pendingFallbackReason = null;
      if (this.streamBatchTimer) {
        clearTimeout(this.streamBatchTimer);
        this.streamBatchTimer = null;
      }
      pendingBatchText = '';
      pendingBatchSentences = 0;
      controller.abort();
      this.abortController = null;
      this.stopGeminiPlaybackOnly();
      this.releaseUrls();
      this.pendingUrls = [];
      this.isPlayingAudio = false;
      this.failedChunks = 0;
      const useLocalHindi = this.shouldUseLocalHindi(options);
      const localHindiEngine = this.selectedLocalHindiEngine(options);
      const localVoiceName = localHindiEngine === 'indus-inaya' ? 'Indus Pocket TTS Inaya' : `Kokoro ${options.kokoroVoice || 'hf_beta'}`;
      const localTimingOffset = this.segmentTimingByIndex.size
        ? Math.max(...this.segmentTimingByIndex.keys()) + 1
        : 0;
      this.onEngineUsedCallback?.(useLocalHindi ? (localHindiEngine === 'indus-inaya' ? 'indus' : 'kokoro') : 'webspeech', useLocalHindi
        ? (options.inayaOnly ? 'Local Inaya selected for the entire reply; no speaker switching.' : `Local voice selected: ${localVoiceName} for Hindi/Hinglish and the installed Windows voice for English.`)
        : reason);
      browserStream = audioService.beginSpeechStream({
        voiceURI: options.voiceURI,
        rate: options.rate,
        pitch: options.pitch,
        offlineOnly: useLocalHindi || this.shouldUseLocalFallback(options),
        kokoroHindi: useLocalHindi,
        localHindiEngine,
        applyVerifiedHindiCorrections: options.applyVerifiedHindiCorrections,
        applyRomanizedHindiDictionary: options.applyRomanizedHindiDictionary,
        hinglishRoutingStrategy: options.hinglishRoutingStrategy,
        forceInayaForTest: options.forceInayaForTest,
        inayaOnly: options.inayaOnly,
        diagnosticId: this.activeSpeechDiagnosticId,
        onDiagnosticAudioChunk: options.onDiagnosticAudioChunk,
        onEngineRoute: (engine, reason) => this.onEngineUsedCallback?.(engine, reason),
        kokoroVoice: options.kokoroVoice || 'hf_beta',
        kokoroSpeed: options.kokoroSpeed,
        kokoroBlendAlpha: options.kokoroBlendAlpha,
        kokoroDeliveryStyle: options.kokoroDeliveryStyle,
        kokoroSentencePause: options.kokoroSentencePause,
        kokoroClausePause: options.kokoroClausePause,
        onKokoroMetrics: options.onKokoroMetrics,
        onSegmentTiming: (timing) => {
          this.recordLocalSegmentTiming(timing, localTimingOffset);
          if (timing.requestStartedMs !== null && !firstSpeechRequestStarted) {
            firstSpeechRequestStarted = true;
            options.onRequestStart?.();
          }
          if (timing.audioReadyMs !== null && !firstGeminiAudioReady) {
            firstGeminiAudioReady = true;
            this.onAudioReadyCallback?.();
          }
        },
        onStart: () => {
          if (!this.isCurrent(runId) || this.hasAudiblePlaybackStarted) return;
          this.hasAudiblePlaybackStarted = true;
          this.onStartCallback?.();
        },
        onEnd: () => this.finish(runId),
        onError: (error) => {
          if (!this.isCurrent(runId)) return;
          this.failedChunks = Math.max(this.failedChunks, Number(error?.failedChunks) || 1);
          this.lastFailureReason = error?.message || 'The local speech engine could not play one or more response segments.';
          speechDiagnostics.setStatus(this.activeSpeechDiagnosticId, 'failed', this.lastFailureReason);
          this.finish(runId);
        },
      });
      const queuedEndOffset = inputFinished ? fullText.length : completedSourceOffset;
      const queuedText = fullText.slice(sourceOffset, queuedEndOffset);
      const remaining = inputFinished ? queuedText.trim() : queuedText.trimStart();
      if (remaining) {
        browserStream.push(remaining);
        spokenSourceOffset = queuedEndOffset;
      }
      if (inputFinished) browserStream.finish();
    };

    this.onStreamingChunkEnded = () => {
      spokenSourceOffset = Math.max(spokenSourceOffset, this.pendingTextEndOffsets[this.playingIndex - 1] || 0);
      if (!pendingFallbackReason) return false;
      startBrowserStream(pendingFallbackReason, spokenSourceOffset);
      return true;
    };
    this.onStreamingPlaybackError = () => {
      pendingFallbackReason = 'Gemini audio could not be played';
      synthesisQueue.length = 0;
      controller.abort();
      startBrowserStream(pendingFallbackReason, spokenSourceOffset);
      return true;
    };

    const enqueueGemini = (text: string, endOffset: number) => {
      for (const chunk of this.chunkTextForGemini(text)) {
        const index = this.totalChunks++;
        this.pendingUrls[index] = undefined;
        this.updateSegmentTiming(index, { textReadyMs: this.segmentElapsedMs() });
        synthesisQueue.push({ index, text: chunk, endOffset });
      }
      pumpSynthesis();
    };

    const submitGeminiBatch = (text: string, endOffset: number) => {
      if (!text.trim() || browserMode) return;
      if (engineAvailable === false) {
        startBrowserStream('server offline');
        return;
      }
      if (engineAvailable === null) {
        waitingForEngine.push({ text, endOffset });
        return;
      }
      enqueueGemini(text, endOffset);
    };

    const flushPendingBatch = () => {
      if (this.streamBatchTimer) {
        clearTimeout(this.streamBatchTimer);
        this.streamBatchTimer = null;
      }
      if (!pendingBatchText) return;
      const text = pendingBatchText;
      const endOffset = pendingBatchEndOffset;
      pendingBatchText = '';
      pendingBatchSentences = 0;
      pendingBatchEndOffset = 0;
      submitGeminiBatch(text, endOffset);
    };

    const pumpSynthesis = () => {
      // Keep each LUNA reply to one active provider request. This prevents
      // avoidable ElevenLabs concurrency rejections while preserving order.
      while (this.isCurrent(runId) && !browserMode && !controller.signal.aborted && activeSynthesis < 1 && synthesisQueue.length) {
        const task = synthesisQueue.shift()!;
        activeSynthesis++;
        this.updateSegmentTiming(task.index, { requestStartedMs: this.segmentElapsedMs() });
        if (!firstSpeechRequestStarted) {
          firstSpeechRequestStarted = true;
          options.onRequestStart?.();
        }
        void this.synthesizeChunk(task.text, controller.signal, options).then(async (result) => {
          if (!this.isCurrent(runId) || browserMode || controller.signal.aborted) {
            if (result.url) {
              this.releasePreparedAudio(result.url);
              URL.revokeObjectURL(result.url);
            }
            await result.streamComplete?.catch(() => {});
            return;
          }
          if (result.ok && result.url) {
            this.pendingUrls[task.index] = result.url;
            this.pendingTextEndOffsets[task.index] = task.endOffset;
            this.currentObjectUrls.push(result.url);
            this.updateSegmentTiming(task.index, {
              provider: result.engine || null,
              audioReadyMs: this.segmentElapsedMs(),
            });
            this.prepareAudioForSegment(result.url, task.index, runId);
            if (!firstGeminiAudioReady) {
              firstGeminiAudioReady = true;
              this.onAudioReadyCallback?.();
            }
            if (!geminiAnnounced) {
              geminiAnnounced = true;
              this.onEngineUsedCallback?.(result.engine || 'gemini', result.notice);
              speechDiagnostics.setStatus(this.activeSpeechDiagnosticId, 'synthesizing', `${result.engine || 'gemini'}: ${result.notice || 'selected for this audio chunk'}`);
            }
          } else {
            this.pendingUrls[task.index] = null;
            this.failedChunks++;
            this.lastFailureReason = result.reason || 'Voice provider could not generate this segment.';
            if (result.quotaLimited) this.quotaLimited = true;
            const reason = this.lastFailureReason;
            this.lastCleanText = audioService.sanitizeTextForSpeech(fullText);
            pendingFallbackReason = reason;
            synthesisQueue.length = 0;
            controller.abort();
            if (this.isPlayingAudio) return;
            if (options.strictProvider) this.finish(runId);
            else startBrowserStream(reason, spokenSourceOffset);
            return;
          }
          this.synthesizedUpTo++;
          this.playNextPending(options, runId);
          // Keep the provider request slot occupied until an early-returning
          // MediaSource response has completely drained. Playback can begin
          // from its first decoded chunk while this await continues.
          await result.streamComplete;
        }).catch(() => {
          if (!this.isCurrent(runId)) return;
          this.failedChunks++;
          this.lastFailureReason = 'The audio stream was interrupted. Your selected voice was kept; try again when the connection recovers.';
          controller.abort();
          this.stopGeminiPlaybackOnly();
          this.finish(runId);
        }).finally(() => {
          if (!this.isCurrent(runId)) return;
          activeSynthesis--;
          if (inputFinished && !synthesisQueue.length && activeSynthesis === 0 && !browserMode && !pendingFallbackReason) {
            this.streamingInputActive = false;
          }
          pumpSynthesis();
          this.playNextPending(options, runId);
        });
      }
    };

    const enqueueSentence = (sentence: string) => {
      const clean = audioService.sanitizeTextForSpeech(sentence);
      if (!clean) return;
      const sourceIndex = fullText.indexOf(sentence, completedSourceOffset);
      const endOffset = sourceIndex >= 0 ? sourceIndex + sentence.length : fullText.length;
      completedSourceOffset = Math.max(completedSourceOffset, endOffset);
      if (browserMode) {
        if (!browserStream) startBrowserStream(options.engine === 'offline' ? 'local device speech selected' : options.engine === 'webspeech' ? 'browser voice selected' : 'cloud speech unavailable');
        browserStream?.push(clean);
        spokenSourceOffset = completedSourceOffset;
        return;
      }
      if (!firstGeminiChunkQueued) {
        firstGeminiChunkQueued = true;
        submitGeminiBatch(clean, endOffset);
        return;
      }
      pendingBatchText = pendingBatchText ? `${pendingBatchText} ${clean}` : clean;
      pendingBatchSentences++;
      pendingBatchEndOffset = endOffset;
      if (pendingBatchSentences >= STREAM_TTS_BATCH_SENTENCES || pendingBatchText.length >= STREAM_TTS_BATCH_CHARS) {
        flushPendingBatch();
      } else if (!this.streamBatchTimer) {
        this.streamBatchTimer = setTimeout(flushPendingBatch, STREAM_TTS_BATCH_WAIT_MS);
      }
    };

    // The first sentence should not wait for a separate health round-trip. A
    // failed TTS request switches to the existing browser-voice fallback.
    const engineReady = Promise.resolve(!browserMode);
    void engineReady.then((available) => {
      if (!this.isCurrent(runId)) return;
      engineAvailable = available;
      if (!available) {
        startBrowserStream('server offline');
        return;
      }
      while (waitingForEngine.length && !browserMode) {
        const pending = waitingForEngine.shift()!;
        enqueueGemini(pending.text, pending.endOffset);
      }
      pumpSynthesis();
      if (inputFinished && !synthesisQueue.length && activeSynthesis === 0 && !browserMode) {
        this.streamingInputActive = false;
        this.playNextPending(options, runId);
      }
    }).catch(() => startBrowserStream('server offline'));

    const flushCompleteSentences = () => {
      let match: RegExpExecArray | null;
      const sentenceEnd = /[.!?।。](?:["'”’)}\]]*)\s+|\n+/;
      while ((match = sentenceEnd.exec(sentenceBuffer))) {
        const end = match.index + match[0].length;
        const sentence = sentenceBuffer.slice(0, end).trim();
        sentenceBuffer = sentenceBuffer.slice(end);
        enqueueSentence(sentence);
      }
      if (sentenceBuffer.length > 700) {
        const splitAt = sentenceBuffer.lastIndexOf(' ', 700);
        if (splitAt > 150) {
          enqueueSentence(sentenceBuffer.slice(0, splitAt));
          sentenceBuffer = sentenceBuffer.slice(splitAt + 1);
        }
      }
    };

    return {
      push: (textDelta) => {
        if (!this.isCurrent(runId) || inputFinished || !textDelta) return;
        fullText += textDelta;
        speechDiagnostics.setOriginalText(this.activeSpeechDiagnosticId, fullText);
        this.lastCleanText = audioService.sanitizeTextForSpeech(fullText);
        sentenceBuffer += textDelta;
        flushCompleteSentences();
      },
      finish: () => {
        if (!this.isCurrent(runId) || inputFinished) return;
        inputFinished = true;
        speechDiagnostics.setOriginalText(this.activeSpeechDiagnosticId, fullText);
        const remainder = sentenceBuffer.trim();
        sentenceBuffer = '';
        if (remainder) enqueueSentence(remainder);
        flushPendingBatch();
        if (browserMode) {
          if (!browserStream) startBrowserStream('browser voice selected');
          browserStream?.finish();
        } else if (engineAvailable === null) {
          return;
        } else {
          while (waitingForEngine.length && !browserMode) {
            const pending = waitingForEngine.shift()!;
            enqueueGemini(pending.text, pending.endOffset);
          }
          pumpSynthesis();
          if (!synthesisQueue.length && activeSynthesis === 0) {
            this.streamingInputActive = false;
            this.playNextPending(options, runId);
          }
        }
      },
    };
  }

  // ---- internals --------------------------------------------------------------

  private isCurrent(runId: number): boolean {
    return this.runId === runId && !this.aborted && this.completedRunId !== runId;
  }

  private startSegmentTiming(options: SpeakOptions): void {
    this.segmentRunStartedAt = performance.now();
    this.segmentTimingByIndex.clear();
    this.lastSegmentPlaybackEndedAt = null;
    this.onSegmentTimingCallback = options.onSegmentTiming || null;
  }

  private recordLocalSegmentTiming(timing: LocalSpeechSegmentTiming, offset: number): void {
    const index = Math.max(0, timing.segment - 1 + offset);
    this.updateSegmentTiming(index, {
      provider: timing.provider,
      textReadyMs: timing.textReadyMs,
      requestStartedMs: timing.requestStartedMs,
      audioReadyMs: timing.audioReadyMs,
      decodeReadyMs: timing.decodeReadyMs,
      playbackStartedMs: timing.playbackStartedMs,
      playbackEndedMs: timing.playbackEndedMs,
      interSegmentGapMs: timing.interSegmentGapMs,
      chunkCount: timing.chunkCount,
      sampleRate: timing.sampleRate,
      workerFirstAudioMs: timing.workerFirstAudioMs,
      workerSynthesisMs: timing.workerSynthesisMs,
      interChunkGapCount: timing.interChunkGapCount,
      maxInterChunkGapMs: timing.maxInterChunkGapMs,
    });
  }

  private segmentElapsedMs(): number {
    return Math.max(0, Math.round(performance.now() - this.segmentRunStartedAt));
  }

  private updateSegmentTiming(index: number, updates: Partial<SpeechSegmentTiming>): void {
    const current = this.segmentTimingByIndex.get(index) || {
      segment: index + 1,
      provider: null,
      textReadyMs: null,
      requestStartedMs: null,
      audioReadyMs: null,
      decodeReadyMs: null,
      playbackStartedMs: null,
      playbackEndedMs: null,
      interSegmentGapMs: null,
    };
    const next = { ...current, ...updates };
    this.segmentTimingByIndex.set(index, next);
    this.onSegmentTimingCallback?.({ ...next });
  }

  private releaseUrls(): void {
    for (const url of this.currentObjectUrls) {
      this.releasePreparedAudio(url);
      try {
        URL.revokeObjectURL(url);
      } catch {}
    }
    this.currentObjectUrls = [];
  }

  private releasePreparedAudio(url: string): void {
    const audio = this.preparedAudioByUrl.get(url);
    if (!audio) return;
    this.preparedAudioByUrl.delete(url);
    try {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    } catch {}
  }

  private prepareAudioForSegment(url: string, index: number, runId: number): void {
    let audio = this.preparedAudioByUrl.get(url);
    if (!audio && typeof Audio !== 'undefined') {
      audio = new Audio(url);
      audio.preload = 'auto';
      this.preparedAudioByUrl.set(url, audio);
      try { audio.load(); } catch {}
    }
    if (!audio) return;

    const markDecoded = () => {
      if (!this.isCurrent(runId)) return;
      this.updateSegmentTiming(index, { decodeReadyMs: this.segmentElapsedMs() });
    };
    if (audio.readyState >= 3) markDecoded();
    else {
      const previous = audio.oncanplay;
      audio.oncanplay = (event) => {
        previous?.call(audio, event);
        markDecoded();
      };
    }
  }

  /** Sentence-boundary grouping into large chunks — 1 TTS request per typical answer. */
  private chunkTextForGemini(text: string): string[] {
    const sentences = text.match(/[^।?!.\n]+[।?!.\n]+|[^।?!.\n]+$/g) || [text];
    const chunks: string[] = [];
    let current = '';
    for (const s of sentences) {
      const sentence = s.trim();
      if (!sentence) continue;
      if ((current + ' ' + sentence).trim().length <= GEMINI_CHUNK_CHARS) {
        current = (current + ' ' + sentence).trim();
      } else {
        if (current) chunks.push(current);
        if (sentence.length > GEMINI_CHUNK_CHARS) {
          for (let i = 0; i < sentence.length; i += GEMINI_CHUNK_CHARS) {
            chunks.push(sentence.slice(i, i + GEMINI_CHUNK_CHARS));
          }
          current = '';
        } else {
          current = sentence;
        }
      }
    }
    if (current) chunks.push(current);
    return chunks;
  }

  private async probeGemini(): Promise<boolean> {
    if (this.geminiAvailable !== null && Date.now() - this.lastProbeAt < 30000) {
      return this.geminiAvailable;
    }
    try {
      const res = await fetch('/api/health', { signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error('health check failed');
      const data = await res.json();
      this.geminiAvailable = data.geminiReachable === true;
    } catch {
      this.geminiAvailable = false;
    }
    this.lastProbeAt = Date.now();
    return this.geminiAvailable;
  }

  private async responseToAudioUrl(response: Response, signal: AbortSignal): Promise<{ url: string; streamComplete?: Promise<void> }> {
    const supportsMse = typeof MediaSource !== 'undefined'
      && MediaSource.isTypeSupported('audio/mpeg')
      && Boolean(response.body);
    if (!supportsMse) {
      const blob = await response.blob();
      if (!blob.size || signal.aborted) throw new Error('ElevenLabs returned no playable audio.');
      const url = URL.createObjectURL(blob);
      const audio = new Audio();
      audio.preload = 'auto';
      audio.src = url;
      this.preparedAudioByUrl.set(url, audio);
      try { audio.load(); } catch {}
      return { url };
    }

    const mediaSource = new MediaSource();
    const url = URL.createObjectURL(mediaSource);
    const reader = response.body!.getReader();
    const audio = new Audio();
    audio.preload = 'auto';
    this.preparedAudioByUrl.set(url, audio);
    try {
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const cleanup = () => {
          clearTimeout(timeout);
          mediaSource.removeEventListener('sourceopen', onOpen);
          signal.removeEventListener('abort', onAbort);
        };
        const finish = (error?: Error) => {
          if (settled) return;
          settled = true;
          cleanup();
          error ? reject(error) : resolve();
        };
        const timeout = setTimeout(() => finish(new Error('Audio stream did not initialize.')), 8000);
        const onOpen = () => finish();
        const onAbort = () => finish(new DOMException('Playback was cancelled.', 'AbortError'));
        mediaSource.addEventListener('sourceopen', onOpen, { once: true });
        signal.addEventListener('abort', onAbort, { once: true });
        if (signal.aborted) onAbort();
        // Attaching the MediaSource URL is what normally causes sourceopen.
        // Install the listener first, then attach/load the element before waiting.
        audio.src = url;
        try { audio.load(); } catch {}
        if (mediaSource.readyState === 'open') onOpen();
      });
      const sourceBuffer = mediaSource.addSourceBuffer('audio/mpeg');
      const append = (chunk: Uint8Array) => new Promise<void>((resolve, reject) => {
        const onUpdate = () => { sourceBuffer.removeEventListener('updateend', onUpdate); sourceBuffer.removeEventListener('error', onError); resolve(); };
        const onError = () => { sourceBuffer.removeEventListener('updateend', onUpdate); sourceBuffer.removeEventListener('error', onError); reject(new Error('Audio decoding failed.')); };
        sourceBuffer.addEventListener('updateend', onUpdate, { once: true });
        sourceBuffer.addEventListener('error', onError, { once: true });
        const exactBuffer = new Uint8Array(chunk.byteLength);
        exactBuffer.set(chunk);
        sourceBuffer.appendBuffer(exactBuffer.buffer);
      });
      let firstChunk = true;
      let rejectFirstChunk!: (error: unknown) => void;
      let firstChunkReady!: () => void;
      const firstReady = new Promise<void>((resolve, reject) => {
        firstChunkReady = resolve;
        rejectFirstChunk = reject;
        signal.addEventListener('abort', () => reject(new DOMException('Playback was cancelled.', 'AbortError')), { once: true });
      });
      const streamComplete = (async () => {
        try {
          while (!signal.aborted) {
            const part = await reader.read();
            if (part.done) break;
            if (!part.value?.byteLength) continue;
            await append(part.value);
            if (firstChunk) {
              firstChunk = false;
              firstChunkReady();
            }
          }
          if (firstChunk && !signal.aborted) throw new Error('ElevenLabs returned an empty audio stream.');
          if (mediaSource.readyState === 'open' && !sourceBuffer.updating) mediaSource.endOfStream();
        } catch (error) {
          rejectFirstChunk(new Error('ElevenLabs audio stream could not be decoded.'));
          try { if (mediaSource.readyState === 'open' && !sourceBuffer.updating) mediaSource.endOfStream('network'); } catch {}
          throw error;
        }
      })();
      // The caller may be cancelled before it gets the result; mark this promise
      // handled now while still returning it for the normal queue to await.
      void streamComplete.catch(() => {});
      await firstReady;
      return { url, streamComplete };
    } catch (error) {
      void reader.cancel().catch(() => {});
      this.releasePreparedAudio(url);
      URL.revokeObjectURL(url);
      throw error;
    }
  }

  private async synthesizeChunk(text: string, signal: AbortSignal, options: SpeakOptions = {}): Promise<SynthResult> {
    let elevenLabsFailure = '';
    let elevenLabsQuotaLimited = false;
    const requestedEngine = options.engine || 'auto';
    const shouldTryGemini = requestedEngine === 'gemini'
      || (!options.strictProvider && requestedEngine !== 'webspeech' && requestedEngine !== 'offline' && (options.fallbackEngine === 'gemini' || (requestedEngine === 'auto' && !options.fallbackEngine)));
    let authHeaders: Record<string, string>;
    try {
      authHeaders = await getApiAuthHeaders();
    } catch {
      return { ok: false, reason: signal.aborted ? 'Speech was cancelled.' : 'LUNA voice server could not be reached' };
    }

    const elevenMessages: Record<string, string> = {
      ELEVENLABS_KEY_MISSING: 'ElevenLabs API key is not configured on the backend',
      ELEVENLABS_KEYS_UNAVAILABLE: 'No eligible ElevenLabs key is available; check key status or cooldown in LUNA Settings',
      ELEVENLABS_VOICE_MISSING: 'ElevenLabs voice ID is not configured on the backend',
      ELEVENLABS_QUOTA: 'ElevenLabs account or project quota is exhausted',
      ELEVENLABS_RATE_LIMIT: 'ElevenLabs is rate limiting speech requests',
      ELEVENLABS_CONCURRENCY: 'ElevenLabs is at its concurrent speech request limit',
      ELEVENLABS_SYSTEM_BUSY: 'ElevenLabs is temporarily busy',
      ELEVENLABS_PLAN_RESTRICTION: 'The configured ElevenLabs library voice is not available through the current plan',
      ELEVENLABS_PAYMENT_REQUIRED: 'ElevenLabs requires plan access for this voice or operation',
      ELEVENLABS_INVALID_REQUEST: 'ElevenLabs rejected the voice request settings',
      ELEVENLABS_VOICE_OR_MODEL: 'ElevenLabs could not find or use the configured voice or model',
      ELEVENLABS_AUTH: 'ElevenLabs rejected its server key',
      ELEVENLABS_ACCESS: 'ElevenLabs voice or model access is unavailable',
      ELEVENLABS_TIMEOUT: 'ElevenLabs speech generation timed out',
    };
    const shouldTryElevenLabs = requestedEngine !== 'gemini' && requestedEngine !== 'webspeech' && requestedEngine !== 'offline';
    if (shouldTryElevenLabs) {
      // Confirmed quota and configuration restrictions stay suppressed for this runtime.
      // A new explicit provider configuration resets these flags; other transient failures
      // keep their bounded cooldown and can recover without restarting LUNA.
      const onCooldown = this.elevenLabsRequiresConfigurationChange
        || this.elevenLabsQuotaCooldown
        || (!options.strictProvider && Date.now() < this.elevenLabsCooldownUntil);
      if (onCooldown) {
        elevenLabsFailure = this.elevenLabsCooldownReason;
        elevenLabsQuotaLimited = this.elevenLabsQuotaCooldown;
      } else {
        try {
          const eleven = await fetch('/api/tts/elevenlabs/stream', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders },
            body: JSON.stringify({ text, modelId: options.modelId, voiceEdition: options.voiceEdition, emotion: options.emotion, usageAuthorized: options.cloudUsageAuthorized }),
            signal,
          });
          if (eleven.ok) {
            const audio = await this.responseToAudioUrl(eleven, signal);
            this.elevenLabsCooldownUntil = 0;
            this.elevenLabsCooldownReason = '';
            this.elevenLabsQuotaCooldown = false;
            this.elevenLabsRequiresConfigurationChange = false;
            return { ok: true, ...audio, engine: 'elevenlabs' };
          }
          const data = await eleven.json().catch(() => ({}));
          const code = String(data?.failureCode || '');
          elevenLabsFailure = elevenMessages[code] || (eleven.status === 401 ? 'LUNA account sign-in is required' : 'ElevenLabs speech generation failed');
          elevenLabsQuotaLimited = code === 'ELEVENLABS_QUOTA';
          const configurationFailures = [
            'ELEVENLABS_AUTH',
            'ELEVENLABS_ACCESS',
            'ELEVENLABS_PLAN_RESTRICTION',
            'ELEVENLABS_PAYMENT_REQUIRED',
            'ELEVENLABS_INVALID_REQUEST',
            'ELEVENLABS_VOICE_OR_MODEL',
            'ELEVENLABS_VOICE_MISSING',
          ];
          const requiresConfigurationChange = configurationFailures.includes(code);
          const cooldownMs = code === 'ELEVENLABS_QUOTA' ? 60_000
            : ['ELEVENLABS_KEYS_UNAVAILABLE'].includes(code) ? 30_000
              : ['ELEVENLABS_RATE_LIMIT', 'ELEVENLABS_CONCURRENCY', 'ELEVENLABS_SYSTEM_BUSY'].includes(code) ? 2_000 : 0;
          if (requiresConfigurationChange || cooldownMs) {
            this.elevenLabsRequiresConfigurationChange = requiresConfigurationChange;
            this.elevenLabsCooldownUntil = Date.now() + cooldownMs;
            this.elevenLabsCooldownReason = elevenLabsFailure;
            this.elevenLabsQuotaCooldown = elevenLabsQuotaLimited;
          }
        } catch {
          if (signal.aborted) return { ok: false, reason: 'Speech was cancelled.' };
          elevenLabsFailure = 'ElevenLabs voice server could not be reached';
          this.elevenLabsCooldownUntil = Date.now() + 2_000;
          this.elevenLabsCooldownReason = elevenLabsFailure;
          this.elevenLabsQuotaCooldown = false;
        }
      }
      if (!shouldTryGemini) return { ok: false, reason: elevenLabsFailure || 'Cloud voice fallback is disabled.', quotaLimited: elevenLabsQuotaLimited };
    }

    if (!shouldTryGemini) return { ok: false, reason: elevenLabsFailure || 'Cloud voice fallback is disabled.', quotaLimited: elevenLabsQuotaLimited };
    if (this.geminiTtsQuotaCooldown || Date.now() < this.geminiTtsCooldownUntil) {
      const reason = this.geminiTtsCooldownReason || 'Gemini voice is temporarily unavailable';
      return { ok: false, reason: elevenLabsFailure ? `${elevenLabsFailure}; ${reason}` : reason, quotaLimited: this.geminiTtsQuotaCooldown };
    }

    try {
      const response = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ text, voiceEdition: options.voiceEdition, emotion: options.emotion, usageAuthorized: options.cloudUsageAuthorized }),
        signal,
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        const code = String(data?.failureCode || '');
        const geminiMessages: Record<string, string> = {
          GEMINI_QUOTA: 'Gemini project quota is exhausted',
          GEMINI_RATE_LIMIT: 'Gemini is rate limiting voice requests',
          GEMINI_BILLING: 'Gemini project billing needs attention',
          GEMINI_INVALID_KEY: 'Gemini rejected the server key',
          GEMINI_ACCESS: 'This Gemini project does not have voice access',
          GEMINI_NETWORK: 'Gemini could not be reached',
          GEMINI_TIMEOUT: 'Gemini voice generation timed out',
          GEMINI_KEY_MISSING: 'Gemini voice is not configured',
        };
        const reason = geminiMessages[code]
          || (response.status === 401 ? 'LUNA account sign-in is required' : data?.quotaLimited ? 'Gemini project quota is exhausted' : 'Gemini voice generation failed');
        const quotaLimited = code === 'GEMINI_QUOTA' || Boolean(data?.quotaLimited);
        if (quotaLimited || ['GEMINI_BILLING', 'GEMINI_ACCESS', 'GEMINI_INVALID_KEY'].includes(code)) {
          this.geminiTtsCooldownUntil = Date.now() + (quotaLimited ? 60_000 : 30_000);
          this.geminiTtsCooldownReason = reason;
          this.geminiTtsQuotaCooldown = quotaLimited;
        }
        return { ok: false, quotaLimited, reason: elevenLabsFailure ? `${elevenLabsFailure}; ${reason}` : reason };
      }
      const blob = await response.blob();
      if (signal.aborted || !blob.size) return { ok: false };
      this.geminiTtsCooldownUntil = 0;
      this.geminiTtsCooldownReason = '';
      this.geminiTtsQuotaCooldown = false;
      return { ok: true, url: URL.createObjectURL(blob), engine: 'gemini', notice: elevenLabsFailure ? `${elevenLabsFailure}; using Gemini voice.` : response.headers.get('X-Luna-TTS-Notice') || undefined };
    } catch {
      if (signal.aborted) return { ok: false, reason: 'Speech was cancelled.' };
      this.geminiTtsCooldownUntil = Date.now() + 2_000;
      this.geminiTtsCooldownReason = 'LUNA voice server could not be reached';
      this.geminiTtsQuotaCooldown = false;
      return { ok: false, reason: elevenLabsFailure ? `${elevenLabsFailure}; LUNA voice server could not be reached` : 'LUNA voice server could not be reached' };
    }
  }

  /** Synthesizes chunks sequentially; playback starts on first success and stays fed. */
  private async pipelinedSpeak(
    chunks: string[],
    options: SpeakOptions,
    runId: number,
    signal: AbortSignal,
  ): Promise<void> {
    let engineAnnounced = false;
    let lastFailureReason = 'Gemini voice generation failed';

    for (let i = 0; i < chunks.length; i++) {
      if (!this.isCurrent(runId)) return;
      this.updateSegmentTiming(i, {
        textReadyMs: this.segmentElapsedMs(),
        requestStartedMs: this.segmentElapsedMs(),
      });
      const result = await this.synthesizeChunk(chunks[i], signal, options);
      if (!this.isCurrent(runId) || signal.aborted) {
        if (result.url) {
          this.releasePreparedAudio(result.url);
          URL.revokeObjectURL(result.url);
        }
        await result.streamComplete?.catch(() => {});
        return;
      }
      if (result.ok && result.url) {
        this.currentObjectUrls.push(result.url);
        this.pendingUrls.push(result.url);
        const index = this.pendingUrls.length - 1;
        this.updateSegmentTiming(index, {
          provider: result.engine || null,
          audioReadyMs: this.segmentElapsedMs(),
        });
        this.prepareAudioForSegment(result.url, index, runId);
        if (!engineAnnounced) {
          engineAnnounced = true;
          this.onEngineUsedCallback?.(result.engine || 'gemini', result.notice);
        }
      } else {
        this.failedChunks++;
        this.pendingUrls.push(null);
        this.lastFailureReason = result.reason || 'Voice provider could not generate this segment.';
        if (options.strictProvider) {
          this.abortController?.abort();
          this.stopGeminiPlaybackOnly();
          this.finish(runId);
          return;
        }
        if (result.quotaLimited) this.quotaLimited = true;
        if (result.reason) lastFailureReason = result.reason;
        // A provider quota is shared by the remaining chunks. Stop here instead
        // of spending more requests that cannot succeed; keep the full reply on
        // the established local voice fallback.
        if (result.quotaLimited) {
          if (options.strictProvider) this.finish(runId);
          else this.switchToWebSpeech(this.lastCleanText, options, lastFailureReason, runId);
          return;
        }
        // Whole answer failed → honest WebSpeech fallback
        if (this.pendingUrls.every((u) => !u) && i === chunks.length - 1) {
          if (options.strictProvider) {
            this.finish(runId);
            return;
          }
          const reason = this.quotaLimited ? 'Gemini project quota is exhausted' : lastFailureReason;
          this.switchToWebSpeech(this.lastCleanText, options, reason, runId);
          return;
        }
      }
      this.synthesizedUpTo = i + 1;
      // Feed the playback chain whenever it has caught up with synthesized data
      if (!this.isPlayingAudio && !this.playbackTimer) {
        if (this.pendingUrls.some((u) => Boolean(u))) {
          if (engineAnnounced && (this.quotaLimited || this.failedChunks > 0)) {
            this.onEngineUsedCallback?.('gemini', this.quotaLimited ? 'voice quota — partial playback' : 'partial voice playback');
            engineAnnounced = false;
          }
          this.playNextPending(options, runId);
        }
      }
      // MSE can return its URL as soon as the first chunk is ready. Do not
      // start a second TTS request until the first response body is drained.
      try { await result.streamComplete; } catch {
        if (!this.isCurrent(runId)) return;
        this.failedChunks++;
        this.lastFailureReason = 'The audio stream was interrupted. Your selected voice was kept; try again when the connection recovers.';
        this.abortController?.abort();
        this.stopGeminiPlaybackOnly();
        this.finish(runId);
        return;
      }
    }
    // Final catch-up in case playback is idle after the last chunk
    if (this.isCurrent(runId) && !this.isPlayingAudio && !this.playbackTimer) {
      this.playNextPending(options, runId);
    }
  }

  private playNextPending(options: SpeakOptions, runId: number): void {
    if (!this.isCurrent(runId) || this.playbackTimer || this.isPlayingAudio) return;

    // Skip failed slots
    while (this.playingIndex < this.pendingUrls.length && this.pendingUrls[this.playingIndex] === null) {
      this.playingIndex++;
    }

    if (this.playingIndex >= this.pendingUrls.length) {
      if (this.streamingInputActive) return;
      if (this.synthesizedUpTo >= this.totalChunks) {
        this.finish(runId);
      }
      // else: idle — synthesis loop will call playNextPending when the next chunk lands
      return;
    }

    const currentIndex = this.playingIndex;
    const url = this.pendingUrls[currentIndex];
    if (url === undefined || url === null) return;
    const audio = this.preparedAudioByUrl.get(url) || new Audio(url);
    this.preparedAudioByUrl.delete(url);
    if (!audio.src) audio.src = url;
    this.audioEl = audio;
    this.isPlayingAudio = true;

    audio.onended = () => {
      if (!this.isCurrent(runId) || this.audioEl !== audio) return;
      const endedAt = performance.now();
      this.updateSegmentTiming(currentIndex, { playbackEndedMs: Math.max(0, Math.round(endedAt - this.segmentRunStartedAt)) });
      this.lastSegmentPlaybackEndedAt = endedAt;
      this.isPlayingAudio = false;
      this.audioEl = null;
      this.playingIndex++;
      if (this.onStreamingChunkEnded?.()) return;
      this.scheduleNext(options, runId, PLAYBACK_GAP_MS);
    };

    audio.onplaying = () => {
      if (!this.isCurrent(runId) || this.audioEl !== audio) return;
      const startedAt = performance.now();
      this.updateSegmentTiming(currentIndex, {
        playbackStartedMs: Math.max(0, Math.round(startedAt - this.segmentRunStartedAt)),
        interSegmentGapMs: this.lastSegmentPlaybackEndedAt === null
          ? null
          : Math.max(0, Math.round(startedAt - this.lastSegmentPlaybackEndedAt)),
      });
      if (!this.hasAudiblePlaybackStarted) {
        this.hasAudiblePlaybackStarted = true;
        this.onStartCallback?.();
      }
    };

    audio.onerror = () => {
      if (!this.isCurrent(runId) || this.audioEl !== audio) return;
      if (!this.hasAudiblePlaybackStarted) {
        this.switchToWebSpeech(this.lastCleanText, options, 'Gemini audio could not be played', runId);
        return;
      }
      this.isPlayingAudio = false;
      this.audioEl = null;
      this.failedChunks++;
      this.lastFailureReason = 'Audio playback failed.';
      if (this.onStreamingPlaybackError?.()) return;
      this.playingIndex++;
      this.scheduleNext(options, runId, 50);
    };

    const switchToFallback = () => {
      // Autoplay restrictions — honest fallback to WebSpeech for the whole answer
      if (!this.isCurrent(runId)) return;
      this.isPlayingAudio = false;
      this.switchToWebSpeech(this.lastCleanText, options, 'audio playback blocked by browser', runId);
    };

    try {
      const playback = audio.play();
      if (playback && typeof playback.catch === 'function') playback.catch(switchToFallback);
    } catch {
      switchToFallback();
    }
  }

  private scheduleNext(options: SpeakOptions, runId: number, delay: number): void {
    if (!this.isCurrent(runId) || this.playbackTimer) return;
    this.playbackTimer = setTimeout(() => {
      this.playbackTimer = null;
      this.playNextPending(options, runId);
    }, delay);
  }

  private stopGeminiPlaybackOnly(): void {
    const audio = this.audioEl;
    this.audioEl = null;
    if (audio) {
      try {
        audio.pause();
        audio.src = '';
      } catch {}
    }
  }

  private switchToWebSpeech(text: string, options: SpeakOptions, reason: string, runId: number): void {
    if (!this.isCurrent(runId)) return;
    if (options.strictProvider) {
      this.abortController?.abort();
      this.stopGeminiPlaybackOnly();
      this.failedChunks = Math.max(1, this.failedChunks);
      this.lastFailureReason = `${reason}. Your selected voice was kept. Choose another voice in Settings.`;
      this.finish(runId);
      return;
    }
    this.fellBackForWholeAnswer = true;
    this.abortController?.abort();
    this.abortController = null;
    if (this.playbackTimer) {
      clearTimeout(this.playbackTimer);
      this.playbackTimer = null;
    }
    this.stopGeminiPlaybackOnly();
    this.releaseUrls();
    this.pendingUrls = [];
    this.isPlayingAudio = false;
    this.speakViaWebSpeech(text, options, reason, runId);
  }

  private finish(runId: number): void {
    if (!this.isCurrent(runId)) return;
    const diagnosticId = this.activeSpeechDiagnosticId;
    speechDiagnostics.setStatus(diagnosticId, this.failedChunks > 0 ? 'failed' : 'completed', this.lastFailureReason);
    this.activeSpeechDiagnosticId = null;
    this.completedRunId = runId;
    this.running = false;
    this.releaseUrls();
    const onError = this.onErrorCallback;
    const onEnd = this.onEndCallback;
    this.onErrorCallback = null;
    this.onEndCallback = null;
    this.onStartCallback = null;
    this.onAudioReadyCallback = null;
    this.onEngineUsedCallback = null;
    this.onStreamingChunkEnded = null;
    this.onStreamingPlaybackError = null;
    this.onSegmentTimingCallback = null;
    if (this.failedChunks > 0 && !this.fellBackForWholeAnswer) {
      onError?.({
        message: this.lastFailureReason || (this.quotaLimited
          ? 'Voice engine quota exhausted — some audio segments could not be generated'
          : `${this.failedChunks} chunk(s) could not be spoken`),
        failedChunks: this.failedChunks,
      });
    }
    onEnd?.();
  }

  private speakViaWebSpeech(text: string, options: SpeakOptions, reason: string, runId: number): void {
    if (!this.isCurrent(runId)) return;
    if (!text.trim()) {
      this.finish(runId);
      return;
    }
    const useLocalHindi = this.shouldUseLocalHindi(options);
    const localHindiEngine = this.selectedLocalHindiEngine(options);
    const localVoiceName = localHindiEngine === 'indus-inaya' ? 'Indus Pocket TTS Inaya' : `Kokoro ${options.kokoroVoice || 'hf_beta'}`;
    let localRequestAnnounced = false;
    let localAudioAnnounced = false;
    this.onEngineUsedCallback?.(useLocalHindi ? (localHindiEngine === 'indus-inaya' ? 'indus' : 'kokoro') : 'webspeech', useLocalHindi
      ? `Local voice selected: ${localVoiceName} for Hindi/Hinglish and the installed Windows voice for English.`
      : reason);
    speechDiagnostics.setStatus(this.activeSpeechDiagnosticId, 'synthesizing', useLocalHindi
      ? `Local ${localVoiceName} for Hindi/Hinglish; matching installed browser voice for English.`
      : `Web Speech selected: ${reason}`);
    audioService.speak(text, {
      voiceURI: options.voiceURI,
      rate: options.rate,
      pitch: options.pitch,
      offlineOnly: useLocalHindi || this.shouldUseLocalFallback(options),
      kokoroHindi: useLocalHindi,
      localHindiEngine,
      applyVerifiedHindiCorrections: options.applyVerifiedHindiCorrections,
      applyRomanizedHindiDictionary: options.applyRomanizedHindiDictionary,
      hinglishRoutingStrategy: options.hinglishRoutingStrategy,
      forceInayaForTest: options.forceInayaForTest,
        inayaOnly: options.inayaOnly,
      diagnosticId: this.activeSpeechDiagnosticId,
      onDiagnosticAudioChunk: options.onDiagnosticAudioChunk,
      onEngineRoute: (engine, reason) => this.onEngineUsedCallback?.(engine, reason),
      kokoroVoice: options.kokoroVoice || 'hf_beta',
      kokoroSpeed: options.kokoroSpeed,
      kokoroBlendAlpha: options.kokoroBlendAlpha,
      kokoroDeliveryStyle: options.kokoroDeliveryStyle,
      kokoroSentencePause: options.kokoroSentencePause,
      kokoroClausePause: options.kokoroClausePause,
      onKokoroMetrics: options.onKokoroMetrics,
      onSegmentTiming: (timing) => {
        this.recordLocalSegmentTiming(timing, 0);
        if (timing.requestStartedMs !== null && !localRequestAnnounced) {
          localRequestAnnounced = true;
          options.onRequestStart?.();
        }
        if (timing.audioReadyMs !== null && !localAudioAnnounced) {
          localAudioAnnounced = true;
          this.onAudioReadyCallback?.();
        }
      },
      onStart: () => {
        if (!this.isCurrent(runId) || this.hasAudiblePlaybackStarted) return;
        speechDiagnostics.setStatus(this.activeSpeechDiagnosticId, 'playing');
        this.hasAudiblePlaybackStarted = true;
        this.onStartCallback?.();
      },
      onEnd: () => this.finish(runId),
      onError: (error) => {
        if (!this.isCurrent(runId)) return;
        this.failedChunks = Math.max(this.failedChunks, 1);
        this.lastFailureReason = error?.message || 'The selected local speech voice could not play this response.';
        speechDiagnostics.setStatus(this.activeSpeechDiagnosticId, 'failed', this.lastFailureReason);
        this.finish(runId);
      },
    });
  }
}

export const speechService = new SpeechService();
