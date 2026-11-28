// Audio Service: WebSpeech engine + microphone input.
// Speech entry point is speechService (Gemini TTS with WebSpeech fallback);
// this module owns browser SpeechSynthesis, the mic and the visualizer data.
import { getApiAuthHeaders } from './supabaseClient';
import {
  boundInayaSegments,
  clampKokoroBlendAlpha,
  clampKokoroSpeed,
  groupKokoroHindiSegments,
  KOKORO_DELIVERY_PROFILES,
  KOKORO_LOCAL_TUNING_KEY,
  normalizeSpeechUnicode,
  resolveKokoroDelivery,
  splitSpeechTextByLanguage,
  splitSpeechTextForLocalHindiEngine,
  prepareSpeechText,
  type KokoroDeliveryStyle,
  type KokoroLocalTuning,
  type HinglishRoutingStrategy,
  type SpeechLanguage,
  type SpeechTextSegment,
} from '../utils/hindiPronunciation';
import { decodeIndusWavPcm16Mono } from '../utils/indusAudio';
import { speechDiagnostics } from './speechDiagnostics';

// Keep existing imports stable while pronunciation logic lives in one auditable module.
export { groupKokoroHindiSegments, splitSpeechTextByLanguage, splitSpeechTextForLocalHindiEngine } from '../utils/hindiPronunciation';
export type { SpeechLanguage, SpeechTextSegment } from '../utils/hindiPronunciation';

export interface VoiceOption {
  name: string;
  lang: string;
  voiceURI: string;
  isHindi: boolean;
  isIndianEnglish: boolean;
  isFemale: boolean;
  isDefault: boolean;
  isLocal: boolean;
}

export interface LocalSpeechSegmentTiming {
  segment: number;
  provider: 'kokoro' | 'indus';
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

export interface LocalKokoroAudioMetrics {
  generationMs: number;
  durationMs: number;
  sampleRate: number;
  phonemeLength: number;
  peakAmplitude: number;
  rmsAmplitude: number;
  clippedSamples: number;
  leadingSilenceMs: number;
  trailingSilenceMs: number;
}

export function readKokoroLocalTuning(): KokoroLocalTuning | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.localStorage.getItem(KOKORO_LOCAL_TUNING_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<KokoroLocalTuning>;
    const styles = Object.keys(KOKORO_DELIVERY_PROFILES);
    if (value.version !== 1 || typeof value.speed !== 'number' || !Number.isFinite(value.speed)
      || typeof value.blendAlpha !== 'number' || !Number.isFinite(value.blendAlpha)
      || typeof value.deliveryStyle !== 'string' || !styles.includes(value.deliveryStyle)) return null;
    return {
      version: 1,
      speed: clampKokoroSpeed(value.speed),
      blendAlpha: clampKokoroBlendAlpha(value.blendAlpha),
      deliveryStyle: value.deliveryStyle as KokoroDeliveryStyle,
    };
  } catch {
    return null;
  }
}

export function saveKokoroLocalTuning(tuning: KokoroLocalTuning): void {
  if (typeof window === 'undefined') return;
  const saved: KokoroLocalTuning = {
    version: 1,
    speed: clampKokoroSpeed(tuning.speed),
    blendAlpha: clampKokoroBlendAlpha(tuning.blendAlpha),
    deliveryStyle: KOKORO_DELIVERY_PROFILES[tuning.deliveryStyle] ? tuning.deliveryStyle : 'natural',
  };
  window.localStorage.setItem(KOKORO_LOCAL_TUNING_KEY, JSON.stringify(saved));
}

export function clearKokoroLocalTuning(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(KOKORO_LOCAL_TUNING_KEY);
}

/** Select matching locales only, with the preferred URI first when it supports the language. */
export function getSpeechSynthesisVoiceCandidates(
  voices: readonly SpeechSynthesisVoice[],
  language: SpeechLanguage,
  preferredVoiceURI = '',
  localOnly = false,
): SpeechSynthesisVoice[] {
  const matching = voices.filter((voice) => {
    const locale = voice.lang.toLowerCase();
    const languageMatches = language === 'hi'
      ? locale === 'hi' || locale.startsWith('hi-')
      : locale === 'en' || locale.startsWith('en-');
    return languageMatches && (!localOnly || voice.localService);
  });

  const nameOf = (voice: SpeechSynthesisVoice) => voice.name.toLowerCase();
  const preferred = matching.filter((voice) => voice.voiceURI === preferredVoiceURI);
  const preferredNameFirst = language === 'hi'
    ? matching.filter((voice) => nameOf(voice).includes('kalpana'))
    : matching.filter((voice) => /zira|jenny|aria|samantha|female/.test(nameOf(voice)));
  const otherPreferred = language === 'hi'
    ? matching.filter((voice) => /female|swara|heera/.test(nameOf(voice)))
    : matching.filter((voice) => voice.lang.toLowerCase() === 'en-in');
  return [...new Set([...preferred, ...preferredNameFirst, ...otherPreferred, ...matching])];
}

/** Select a voice that matches the utterance language; never reuse an unrelated locale. */
export function selectSpeechSynthesisVoice(
  voices: readonly SpeechSynthesisVoice[],
  language: SpeechLanguage,
  preferredVoiceURI = '',
  localOnly = false,
): SpeechSynthesisVoice | null {
  return getSpeechSynthesisVoiceCandidates(voices, language, preferredVoiceURI, localOnly)[0] || null;
}

/** Long enough for slower local speech while bounding a renderer/engine hang. */
export function speechSynthesisWatchdogTimeoutMs(textLength: number): number {
  return Math.min(180_000, Math.max(30_000, Math.ceil(Math.max(0, textLength) * 300) + 25_000));
}

interface IWindow extends Window {
  SpeechRecognition?: any;
  webkitSpeechRecognition?: any;
}

interface ListeningOptions {
  lang?: string;
  languageMode?: 'hindi' | 'english' | 'hinglish';
  onInterim: (text: string) => void;
  onFinal: (text: string) => void;
  onAudioFinal?: (recording: Blob) => void;
  onTiming?: (timing: VoiceCaptureTiming) => void;
  onError: (error: string) => void;
  onStatusChange: (isListening: boolean) => void;
}

export interface VoiceCaptureTiming {
  microphoneStartupMs?: number;
  lastSpeechActivityMs?: number;
  speechEndDetectedMs?: number;
  endpointSilenceMs?: number;
  transcriptReadyMs?: number;
  recognitionFinalizeMs?: number;
  recordingReadyMs?: number;
  recordingFinalizeMs?: number;
  /** Monotonic renderer timestamps used only for the in-memory timing panel. */
  captureStartedAt?: number;
  lastSpeechActivityAt?: number;
  speechEndDetectedAt?: number;
  transcriptReadyAt?: number;
  recordingReadyAt?: number;
}

export type RecognitionSilenceAction = 'submit-final' | 'request-finalization' | 'none';

export const SPEECH_END_SILENCE_MS = 650;
export const RECOGNITION_FINALIZATION_TIMEOUT_MS = 2500;

export function getRecognitionSilenceAction(finalText: string, interimText: string): RecognitionSilenceAction {
  if (finalText.trim()) return 'submit-final';
  if (interimText.trim()) return 'request-finalization';
  return 'none';
}

export function parseRecognitionResults(results: ArrayLike<any>): { finalText: string; interimText: string } {
  const finalParts: string[] = [];
  const interimParts: string[] = [];
  for (let i = 0; i < results.length; i++) {
    const transcript = String(results[i]?.[0]?.transcript || '').trim();
    if (!transcript) continue;
    if (results[i]?.isFinal) finalParts.push(transcript);
    else interimParts.push(transcript);
  }
  return { finalText: finalParts.join(' ').trim(), interimText: interimParts.join(' ').trim() };
}

class AudioService {
  private recognition: any = null;
  private isListeningActive: boolean = false;
  private listeningSessionId = 0;
  private finalTranscript = '';
  private interimTranscript = '';
  private currentListenOptions: ListeningOptions | null = null;
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private micStream: MediaStream | null = null;
  private animFrameId: number | null = null;
  private synth: SpeechSynthesis | null = null;
  private isSpeakingActive: boolean = false;
  private silenceTimer: any = null;
  private recognitionFinalizeTimer: ReturnType<typeof setTimeout> | null = null;
  private recorder: MediaRecorder | null = null;
  private recorderChunks: BlobPart[] = [];
  private recorderSessionId = 0;
  private recorderCommitRequested = false;
  private isFinalizingDesktopRecording = false;
  private noSpeechTimer: ReturnType<typeof setTimeout> | null = null;
  private maxRecordingTimer: ReturnType<typeof setTimeout> | null = null;
  private desktopRecording = false;
  private desktopVoiceActivityAt = 0;
  private desktopVoiceDetected = false;
  private desktopCaptureStartedAt = 0;
  private desktopFinalizationStartedAt = 0;

  // Sequential speech queue state (ensures LUNA speaks full multi-sentence responses without cutting off)
  private speechQueue: SpeechTextSegment[] = [];
  private currentQueueIndex: number = 0;
  private isQueueRunning: boolean = false;
  private speechStreamOpen = false;
  private activeQueueUtterance = false;
  private waitingForVoiceList = false;
  private currentVoiceAttempt = 0;
  private currentVoiceCandidates: SpeechSynthesisVoice[] = [];
  private utteranceWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
  private speechRunId = 0;
  private currentVoiceURI: string = '';
  private currentSpeechRate: number = 0.98;
  private currentSpeechPitch: number = 1.10;
  private offlineOnly = false;
  private onQueueStartCallback: (() => void) | null = null;
  private onQueueEndCallback: (() => void) | null = null;
  private hasQueueStarted = false;
  private onQueueErrorCallback: ((info: { failedChunks: number; totalChunks: number; message?: string }) => void) | null = null;
  private failedChunks: number = 0;
  private totalChunks: number = 0;
  private queueFailureMessage = '';
  private kokoroHindi = false;
  private localHindiEngine: 'kokoro' | 'indus-inaya' = 'kokoro';
  private kokoroVoice: 'hf_beta' | 'hf_alpha' = 'hf_beta';
  private currentKokoroSpeed = 0.98;
  private currentKokoroBlendAlpha = 0;
  private currentKokoroSentencePause = 0.25;
  private currentKokoroClausePause = 0.10;
  private onKokoroMetrics: ((metrics: LocalKokoroAudioMetrics) => void) | null = null;
  private kokoroPrefetchCursor = 0;
  private kokoroPendingByIndex = new Map<number, Promise<void>>();
  private kokoroReadyByIndex = new Map<number, { url: string; durationMs: number }>();
  private kokoroFailedByIndex = new Map<number, string>();
  private kokoroAudio: HTMLAudioElement | null = null;
  private kokoroAudioUrl = '';
  private indusReadyByIndex = new Map<number, AudioBuffer[]>();
  private indusFinishedIndexes = new Set<number>();
  private indusPlaybackContext: AudioContext | null = null;
  private indusActiveSources = new Map<AudioBufferSourceNode, number>();
  private indusScheduledUntilByIndex = new Map<number, number>();
  private indusSchedulingIndexes = new Set<number>();
  private indusPlaybackStartedIndexes = new Set<number>();
  private kokoroRunStartedAt = 0;
  private kokoroLastPlaybackEndedAt: number | null = null;
  private kokoroSegmentTimings = new Map<number, LocalSpeechSegmentTiming>();
  private onLocalSegmentTiming: ((timing: LocalSpeechSegmentTiming) => void) | null = null;
  private speechDiagnosticId: string | null = null;
  private onDiagnosticAudioChunk: ((audio: Uint8Array, index: number) => void) | null = null;
  private onEngineRouteCallback: ((engine: 'indus' | 'kokoro' | 'webspeech', reason: string) => void) | null = null;
  private indusChunkGapsByIndex = new Map<number, { count: number; maxMs: number }>();
  private kokoroRunFailure = '';

  private configureKokoroTuning(options: {
    rate?: number;
    kokoroSpeed?: number;
    kokoroBlendAlpha?: number;
    kokoroDeliveryStyle?: KokoroDeliveryStyle;
    kokoroSentencePause?: number;
    kokoroClausePause?: number;
    onKokoroMetrics?: (metrics: LocalKokoroAudioMetrics) => void;
  }): void {
    const saved = readKokoroLocalTuning();
    const style = options.kokoroDeliveryStyle || saved?.deliveryStyle || 'natural';
    const baseSpeed = options.kokoroSpeed ?? saved?.speed ?? options.rate ?? 0.98;
    const delivery = resolveKokoroDelivery(baseSpeed, style);
    this.currentKokoroSpeed = delivery.speed;
    this.currentKokoroBlendAlpha = clampKokoroBlendAlpha(options.kokoroBlendAlpha ?? saved?.blendAlpha ?? 0);
    this.currentKokoroSentencePause = Math.max(0, Math.min(0.6, options.kokoroSentencePause ?? delivery.sentencePause));
    this.currentKokoroClausePause = Math.max(0, Math.min(0.3, options.kokoroClausePause ?? delivery.clausePause));
    this.onKokoroMetrics = options.onKokoroMetrics || null;
  }

  // Hold references to utterances — Chrome garbage-collects them mid-speech otherwise
  private activeUtterances: SpeechSynthesisUtterance[] = [];

  // Dedicated HTML5 audio element for playing the user's authentic reference voice sample
  private referenceAudio: HTMLAudioElement | null = null;
  private referenceObjectUrl: string | null = null;
  private isReferencePlaying: boolean = false;

  // Throttled frequency buffer for 60fps canvas visualizer
  private currentFrequencyBuffer: Uint8Array = new Uint8Array(32);
  private currentVolume: number = 0;

  constructor() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      this.synth = window.speechSynthesis;
    }
    if (typeof window !== 'undefined') {
      try {
        this.referenceAudio = new Audio();
        this.referenceAudio.preload = 'none';
        this.referenceAudio.onended = () => {
          this.isReferencePlaying = false;
          this.isSpeakingActive = false;
          const cb = this.onQueueEndCallback;
          this.onQueueEndCallback = null;
          cb?.();
        };
        this.referenceAudio.onerror = () => {
          this.isReferencePlaying = false;
        };
      } catch (e) {
        console.warn('Reference audio init warning:', e);
      }
    }
  }

  public isSpeechRecognitionSupported(): boolean {
    if (typeof window === 'undefined') return false;
    const win = window as IWindow;
    if (this.usesDirectAudioChat()) {
      return typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);
    }
    return Boolean(win.SpeechRecognition || win.webkitSpeechRecognition);
  }

  public usesDirectAudioChat(): boolean {
    if (typeof window === 'undefined') return false;
    const location = window.location;
    return Boolean(location && location.hostname === '127.0.0.1' && new URLSearchParams(location.search).get('desktop') === '1');
  }

  public getLiveFrequencyData(): { volume: number; frequencies: Uint8Array } {
    return {
      volume: this.currentVolume,
      frequencies: this.currentFrequencyBuffer,
    };
  }

  // --- 1. MICROPHONE INPUT WITH AUTO-SILENCE DETECTION ---

  public async startListening(options: ListeningOptions): Promise<boolean> {
    if (typeof window === 'undefined') {
      options.onError('Microphone input is only available in a browser.');
      return false;
    }

    const win = window as IWindow;
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    const useDirectAudioChat = this.usesDirectAudioChat();
    if (useDirectAudioChat && typeof MediaRecorder === 'undefined') {
      options.onError('This Windows build cannot record microphone audio. Update LUNA or use Chat mode.');
      return false;
    }

    if (!SpeechRec && !useDirectAudioChat) {
      options.onError('Speech recognition not supported in this browser. Please use Chrome, Edge, or Android Chrome.');
      return false;
    }

    // Invalidate any prior startListening call, including one still waiting for permission.
    this.stopListening();
    const sessionId = ++this.listeningSessionId;
    const listenRequestedAt = performance.now();
    let captureStartedAt: number | null = null;
    let recognitionStopRequestedAt: number | null = null;
    let silenceFinalizationRequested = false;
    let transcriptReadyReported = false;
    this.currentListenOptions = options;
    this.finalTranscript = '';
    this.interimTranscript = '';

    // Immediately stop any currently playing voice speech (all engines) so LUNA doesn't hear herself
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('luna:stop-speaking'));
    }
    this.stopSpeaking();

    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (sessionId !== this.listeningSessionId) {
        stream.getTracks().forEach((track) => track.stop());
        return false;
      }
      this.micStream = stream;
    } catch (micErr) {
      if (sessionId !== this.listeningSessionId) return false;
      if (useDirectAudioChat) {
        const name = (micErr as any)?.name;
        const message = name === 'NotAllowedError' || name === 'PermissionDeniedError'
          ? 'Microphone permission was denied. Allow microphone access in Windows Settings and LUNA, then retry.'
          : name === 'NotFoundError' || name === 'DevicesNotFoundError'
            ? 'No microphone was found. Connect or enable a microphone, then retry.'
            : name === 'NotReadableError' || name === 'TrackStartError'
              ? 'The microphone is busy or Windows could not open it. Close other apps using it, then retry.'
              : name === 'SecurityError'
                ? 'Windows or Electron blocked microphone access. Allow microphone access in Windows Privacy settings, then restart LUNA.'
                : 'Microphone could not start. Check that it is connected, enabled, and available, then retry.';
        this.stopListening();
        options.onStatusChange(false);
        options.onError(message);
        return false;
      }
      // In web browsers, speech recognition owns microphone permission. The
      // separate visualizer stream is optional and must not block recognition.
      console.warn('Microphone visualizer stream unavailable:', micErr);
    }

    // AudioContext powers the visualizer only. Its failure must not be treated
    // as a microphone permission error or prevent microphone recording.
    if (stream) {
      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx) {
          const audioContext = new AudioCtx();
          this.audioContext = audioContext;
          if (audioContext.state === 'suspended') await audioContext.resume();
          if (sessionId !== this.listeningSessionId || this.audioContext !== audioContext) return false;
          const source = audioContext.createMediaStreamSource(stream);
          this.analyser = audioContext.createAnalyser();
          this.analyser.fftSize = 64;
          source.connect(this.analyser);

          const bufferLength = this.analyser.frequencyBinCount;
          const dataArray = new Uint8Array(bufferLength);
          let lastThrottleTime = 0;
          const checkAudio = (timestamp: number) => {
            if (sessionId !== this.listeningSessionId || !this.analyser) return;
            if (timestamp - lastThrottleTime >= 40) {
              lastThrottleTime = timestamp;
              this.analyser.getByteFrequencyData(dataArray);
              let sum = 0;
              for (let i = 0; i < bufferLength; i++) sum += dataArray[i];
              const avg = sum / bufferLength;
              this.currentVolume = Math.min(1, avg / 120);
              this.currentFrequencyBuffer.set(dataArray.slice(0, 32));
              if (this.desktopRecording && this.recorderSessionId === sessionId) {
                const now = performance.now();
                if (this.currentVolume >= 0.055) {
                  this.desktopVoiceDetected = true;
                  this.desktopVoiceActivityAt = now;
                  if (this.desktopCaptureStartedAt) {
                    options.onTiming?.({
                      lastSpeechActivityMs: Math.round(now - this.desktopCaptureStartedAt),
                      lastSpeechActivityAt: now,
                    });
                  }
                  if (this.noSpeechTimer) {
                    clearTimeout(this.noSpeechTimer);
                    this.noSpeechTimer = null;
                  }
                } else if (this.desktopVoiceDetected && now - this.desktopVoiceActivityAt >= SPEECH_END_SILENCE_MS) {
                  if (this.desktopCaptureStartedAt) {
                    options.onTiming?.({
                      speechEndDetectedMs: Math.round(now - this.desktopCaptureStartedAt),
                      endpointSilenceMs: Math.round(now - this.desktopVoiceActivityAt),
                      speechEndDetectedAt: now,
                    });
                  }
                  this.stopListening(true);
                  return;
                }
              }
            }
            this.animFrameId = requestAnimationFrame(checkAudio);
          };
          this.animFrameId = requestAnimationFrame(checkAudio);
        }
      } catch (visualizerError) {
        console.warn('Microphone visualizer unavailable:', visualizerError);
        if (this.audioContext && this.audioContext.state !== 'closed') void this.audioContext.close().catch(() => {});
        this.audioContext = null;
        this.analyser = null;
      }
    }

    try {
      if (sessionId !== this.listeningSessionId) return false;
      if (useDirectAudioChat) {
        if (!stream) {
          this.stopListening();
          options.onStatusChange(false);
          options.onError('Microphone audio could not be captured. Check microphone permissions and retry.');
          return false;
        }
        return this.startDesktopRecording(stream, options, sessionId, listenRequestedAt);
      }

      // WebSpeech Recognition setup
      this.recognition = new SpeechRec();
      const recognition = this.recognition;
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;
      recognition.lang = options.lang || 'hi-IN'; // Default to Hindi

      const resetSilenceTimer = () => {
        if (this.silenceTimer) {
          clearTimeout(this.silenceTimer);
        }
        this.silenceTimer = setTimeout(() => {
          this.silenceTimer = null;
          if (sessionId !== this.listeningSessionId || !this.isListeningActive || silenceFinalizationRequested) return;
          const final = this.finalTranscript.trim();
          const action = getRecognitionSilenceAction(final, this.interimTranscript);
          if (action === 'none') return;
          const now = performance.now();
          if (captureStartedAt !== null) {
            options.onTiming?.({
              speechEndDetectedMs: Math.round(now - captureStartedAt),
              endpointSilenceMs: SPEECH_END_SILENCE_MS,
              speechEndDetectedAt: now,
            });
          }
          if (action === 'submit-final') {
            this.stopListening();
            options.onStatusChange(false);
            options.onFinal(final);
            return;
          }
          silenceFinalizationRequested = true;
          recognitionStopRequestedAt = now;
          this.recognitionFinalizeTimer = setTimeout(() => {
            if (sessionId !== this.listeningSessionId || this.recognition !== recognition) return;
            this.stopListening();
            options.onStatusChange(false);
            options.onError('The speech service did not finish the transcript promptly. Please try again or type your message.');
          }, RECOGNITION_FINALIZATION_TIMEOUT_MS);
          try {
            // Ask the browser recognizer to finalize now; otherwise it may wait
            // on its remote speech service while the user sees no response.
            recognition.stop();
          } catch {
            this.stopListening();
            options.onStatusChange(false);
            options.onError('Speech recognition could not finalize. Please retry or type your message.');
          }
        }, SPEECH_END_SILENCE_MS);
      };

      recognition.onstart = () => {
        if (sessionId !== this.listeningSessionId) return;
        captureStartedAt = performance.now();
        options.onTiming?.({ microphoneStartupMs: Math.round(captureStartedAt - listenRequestedAt) });
        this.isListeningActive = true;
        options.onStatusChange(true);
      };

      recognition.onresult = (event: any) => {
        if (sessionId !== this.listeningSessionId) return;
        const transcript = parseRecognitionResults(event.results);
        this.finalTranscript = transcript.finalText;
        this.interimTranscript = transcript.interimText;
        const resultAt = performance.now();
        if (transcript.finalText.trim() && !transcriptReadyReported && captureStartedAt !== null) {
          transcriptReadyReported = true;
          options.onTiming?.({
            transcriptReadyMs: Math.round(resultAt - captureStartedAt),
            transcriptReadyAt: resultAt,
          });
        }
        const visibleText = [this.finalTranscript, this.interimTranscript].filter(Boolean).join(' ');
        if (visibleText) {
          options.onInterim(visibleText);
          if (captureStartedAt !== null) {
              options.onTiming?.({
                lastSpeechActivityMs: Math.round(resultAt - captureStartedAt),
                lastSpeechActivityAt: resultAt,
              });
          }
          if (silenceFinalizationRequested && transcript.finalText.trim()) {
            const final = transcript.finalText.trim();
            const now = resultAt;
            if (this.recognitionFinalizeTimer) {
              clearTimeout(this.recognitionFinalizeTimer);
              this.recognitionFinalizeTimer = null;
            }
            if (recognitionStopRequestedAt !== null) options.onTiming?.({ recognitionFinalizeMs: Math.round(now - recognitionStopRequestedAt) });
            this.stopListening();
            options.onStatusChange(false);
            options.onFinal(final);
            return;
          }
          if (!silenceFinalizationRequested) resetSilenceTimer();
        }
      };

      recognition.onerror = (event: any) => {
        if (sessionId !== this.listeningSessionId) return;
        console.warn('Speech recognition status:', event.error);
        if (event.error === 'not-allowed') {
          options.onError('Microphone permission was denied. Allow microphone access in your browser settings, then retry.');
        } else if (event.error === 'service-not-allowed') {
          options.onError('This browser blocked its online speech-recognition service. Try the LUNA Windows app or another supported browser.');
        } else if (event.error === 'network') {
          options.onError('The browser speech-recognition network service failed. Retry, check the connection, or use the Windows LUNA app’s server-side transcription.');
        } else if (event.error === 'audio-capture') {
          options.onError('The browser could not access an audio input. Check Windows microphone privacy settings and close other apps using the microphone.');
        } else if (event.error === 'language-not-supported') {
          options.onError('This browser does not support the selected speech language. Choose another language or use the Windows LUNA app.');
        } else if (event.error === 'aborted') {
          // A deliberate stop is not a microphone failure.
        } else if (event.error !== 'no-speech') {
          options.onError('Browser speech recognition failed. Retry or use Chat mode.');
        }
        if (event.error !== 'no-speech') {
          this.stopListening();
          options.onStatusChange(false);
        }
      };

      recognition.onend = () => {
        if (sessionId !== this.listeningSessionId) return;
        const final = this.finalTranscript.trim();
        const now = performance.now();
        if (captureStartedAt !== null && final && !transcriptReadyReported) {
          transcriptReadyReported = true;
          options.onTiming?.({
            transcriptReadyMs: Math.round(now - captureStartedAt),
            transcriptReadyAt: now,
          });
        }
        if (recognitionStopRequestedAt !== null) options.onTiming?.({ recognitionFinalizeMs: Math.round(now - recognitionStopRequestedAt) });
        this.stopListening();
        options.onStatusChange(false);
        // Only finalized browser recognition results may be submitted.
        if (final) options.onFinal(final);
        else if (silenceFinalizationRequested) options.onError('The speech service did not return a final transcript. Please try again or type your message.');
      };

      recognition.start();
      return true;
    } catch (err: any) {
      if (sessionId !== this.listeningSessionId) return false;
      console.error('Speech recognition failed to start:', err);
      options.onError(err.message || 'Speech recognition initialization failed');
      this.stopListening();
      options.onStatusChange(false);
      return false;
    }
  }

  public stopListening(commitFinal = false): void {
    if (this.recorder) {
      this.stopGeminiRecording(commitFinal);
      return;
    }
    if (this.isFinalizingDesktopRecording && !commitFinal) {
      this.isFinalizingDesktopRecording = false;
      this.listeningSessionId++;
      this.currentListenOptions = null;
    }
    const final = commitFinal ? this.finalTranscript.trim() : '';
    const options = this.currentListenOptions;
    this.listeningSessionId++;
    if (this.silenceTimer) {
      clearTimeout(this.silenceTimer);
      this.silenceTimer = null;
    }
    if (this.recognitionFinalizeTimer) {
      clearTimeout(this.recognitionFinalizeTimer);
      this.recognitionFinalizeTimer = null;
    }
    const recognition = this.recognition;
    this.recognition = null;
    if (recognition) {
      try {
        recognition.onstart = null;
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        recognition.stop();
      } catch {}
    }
    this.cleanupAudioStream();
    this.isListeningActive = false;
    this.finalTranscript = '';
    this.interimTranscript = '';
    this.currentListenOptions = null;
    if (final && options) {
      options.onStatusChange(false);
      options.onFinal(final);
    }
  }

  private startDesktopRecording(stream: MediaStream, options: ListeningOptions, sessionId: number, listenRequestedAt: number): boolean {
    try {
      const mimeType = typeof MediaRecorder.isTypeSupported === 'function'
        ? ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
          .find((candidate) => MediaRecorder.isTypeSupported(candidate)) || ''
        : '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      this.recorder = recorder;
      this.recorderChunks = [];
      this.recorderSessionId = sessionId;
      this.recorderCommitRequested = false;
      this.desktopRecording = true;
      this.desktopVoiceActivityAt = 0;
      this.desktopVoiceDetected = false;
      this.desktopCaptureStartedAt = 0;
      this.desktopFinalizationStartedAt = 0;

      recorder.ondataavailable = (event) => {
        if (sessionId === this.listeningSessionId && event.data?.size) this.recorderChunks.push(event.data);
      };
      recorder.onerror = () => {
        if (sessionId !== this.listeningSessionId) return;
        this.stopListening();
        options.onStatusChange(false);
        options.onError('Microphone recording stopped unexpectedly. Check the microphone and retry.');
      };
      recorder.onstop = () => {
        if (sessionId !== this.listeningSessionId || !this.recorderCommitRequested) return;
        const recording = new Blob(this.recorderChunks, { type: recorder.mimeType || mimeType || 'audio/webm' });
        this.recorderChunks = [];
        this.cleanupAudioStream();
        this.deliverDesktopRecording(recording, sessionId, options);
      };
      recorder.start(250);
      this.desktopCaptureStartedAt = performance.now();
      options.onTiming?.({
        microphoneStartupMs: Math.round(this.desktopCaptureStartedAt - listenRequestedAt),
        captureStartedAt: this.desktopCaptureStartedAt,
      });
      this.isListeningActive = true;
      options.onStatusChange(true);

      if (this.analyser) {
        this.noSpeechTimer = setTimeout(() => {
          if (sessionId !== this.listeningSessionId || this.desktopVoiceDetected) return;
          this.stopListening(false);
          options.onStatusChange(false);
          options.onError('No speech detected. Check your microphone level and try again.');
        }, 14000);
      }
      this.maxRecordingTimer = setTimeout(() => {
        if (sessionId !== this.listeningSessionId || !this.desktopRecording) return;
        if (this.analyser && !this.desktopVoiceDetected) {
          this.stopListening(false);
          options.onStatusChange(false);
          options.onError('No speech detected. Check your microphone level and try again.');
        } else {
          this.stopListening(true);
        }
      }, 30000);
      return true;
    } catch {
      this.stopListening();
      options.onStatusChange(false);
      options.onError('LUNA could not start microphone recording. Check microphone permissions and retry.');
      return false;
    }
  }

  private stopGeminiRecording(commit: boolean): void {
    const recorder = this.recorder;
    const options = this.currentListenOptions;
    const sessionId = this.recorderSessionId;
    this.recorder = null;
    this.desktopRecording = false;
    this.isListeningActive = false;
    this.clearRecordingTimers();

    if (!commit || !recorder || !options) {
      this.listeningSessionId++;
      this.recorderCommitRequested = false;
      this.recorderChunks = [];
      this.currentListenOptions = null;
      if (recorder) {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.onerror = null;
        try { if (recorder.state !== 'inactive') recorder.stop(); } catch {}
      }
      this.cleanupAudioStream();
      return;
    }

    this.recorderCommitRequested = true;
    this.isFinalizingDesktopRecording = true;
    this.desktopFinalizationStartedAt = performance.now();
    options.onStatusChange(false);
    if (recorder.state === 'inactive') {
      const recording = new Blob(this.recorderChunks, { type: recorder.mimeType || 'audio/webm' });
      this.recorderChunks = [];
      this.cleanupAudioStream();
      this.deliverDesktopRecording(recording, sessionId, options);
      return;
    }
    try {
      recorder.stop();
    } catch {
      this.cleanupAudioStream();
      if (this.finishDesktopRecording(sessionId)) options.onError('LUNA could not finish the recording. Please try again.');
    }
  }

  private deliverDesktopRecording(recording: Blob, sessionId: number, options: ListeningOptions): void {
    if (sessionId !== this.listeningSessionId) return;
    if (recording.size < 512) {
      if (this.finishDesktopRecording(sessionId)) options.onError('No clear speech was captured. Try again closer to the microphone.');
      return;
    }
    const readyAt = performance.now();
    options.onTiming?.({
      recordingReadyMs: this.desktopCaptureStartedAt ? Math.round(readyAt - this.desktopCaptureStartedAt) : undefined,
      recordingFinalizeMs: this.desktopFinalizationStartedAt ? Math.round(readyAt - this.desktopFinalizationStartedAt) : undefined,
      recordingReadyAt: readyAt,
    });
    if (this.finishDesktopRecording(sessionId)) {
      if (options.onAudioFinal) options.onAudioFinal(recording);
      else options.onError('Voice chat is unavailable here. Use a supported browser or Chat mode.');
    }
  }

  private finishDesktopRecording(sessionId: number): boolean {
    if (sessionId !== this.listeningSessionId) return false;
    this.isFinalizingDesktopRecording = false;
    this.recorderCommitRequested = false;
    this.currentListenOptions = null;
    this.listeningSessionId++;
    return true;
  }

  private clearRecordingTimers(): void {
    if (this.noSpeechTimer) {
      clearTimeout(this.noSpeechTimer);
      this.noSpeechTimer = null;
    }
    if (this.maxRecordingTimer) {
      clearTimeout(this.maxRecordingTimer);
      this.maxRecordingTimer = null;
    }
  }

  private cleanupAudioStream(): void {
    if (this.animFrameId) {
      cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((track) => track.stop());
      this.micStream = null;
    }
    const audioContext = this.audioContext;
    this.audioContext = null;
    this.analyser = null;
    if (audioContext && audioContext.state !== 'closed') void audioContext.close().catch(() => {});
    this.currentVolume = 0;
    this.currentFrequencyBuffer.fill(0);
  }

  // --- 2. SEQUENTIAL SPEECH QUEUE ENGINE (WebSpeech) ---

  public async getAvailableVoices(): Promise<VoiceOption[]> {
    return this.mapVoices(await this.waitForNativeVoices());
  }

  /** Keeps settings voice lists fresh if Windows/Chromium exposes voices after startup. */
  public subscribeToVoiceChanges(onChange: (voices: VoiceOption[]) => void): () => void {
    if (!this.synth) return () => {};
    const handler = () => onChange(this.mapVoices(this.synth?.getVoices() || []));
    this.synth.addEventListener('voiceschanged', handler);
    return () => this.synth?.removeEventListener('voiceschanged', handler);
  }

  private waitForNativeVoices(timeoutMs = 2500): Promise<SpeechSynthesisVoice[]> {
    if (!this.synth) return Promise.resolve([]);
    const initial = this.synth.getVoices();
    if (initial.length) return Promise.resolve(initial);

    return new Promise((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const cleanup = () => {
        if (timer) clearTimeout(timer);
        this.synth?.removeEventListener('voiceschanged', onVoicesChanged);
      };
      const finish = (allowEmpty: boolean) => {
        if (settled) return;
        const available = this.synth?.getVoices() || [];
        if (!available.length && !allowEmpty) return;
        settled = true;
        cleanup();
        resolve(available);
      };
      const onVoicesChanged = () => finish(false);
      this.synth?.addEventListener('voiceschanged', onVoicesChanged);
      timer = setTimeout(() => finish(true), timeoutMs);
      // Recheck in case the voice list populated between the first read and listener registration.
      queueMicrotask(() => finish(false));
    });
  }

  private mapVoices(voices: SpeechSynthesisVoice[]): VoiceOption[] {
    return voices.map((v) => {
      const name = v.name.toLowerCase();
      const lang = v.lang.toLowerCase();
      const isHindi = lang.includes('hi') || name.includes('hindi');
      const isIndianEnglish = lang.includes('en-in') || name.includes('india');
      const isFemale =
        name.includes('female') ||
        name.includes('girl') ||
        name.includes('swara') ||
        name.includes('kalpana') ||
        name.includes('heera') ||
        name.includes('zira') ||
        name.includes('samantha') ||
        name.includes('victoria') ||
        name.includes('aria') ||
        name.includes('jenny');

      return {
        name: v.name,
        lang: v.lang,
        voiceURI: v.voiceURI,
        isHindi,
        isIndianEnglish,
        isFemale,
        isDefault: v.default,
        isLocal: v.localService === true,
      };
    });
  }

  /**
   * Splits a long AI response into sentence chunks and queues them in order.
   * Ensures that LUNA speaks the ENTIRE multi-sentence answer without truncation!
   */
  public speak(
    text: string,
    options?: {
      voiceURI?: string;
      rate?: number;
      pitch?: number;
      offlineOnly?: boolean;
      kokoroHindi?: boolean;
      localHindiEngine?: 'kokoro' | 'indus-inaya';
      applyVerifiedHindiCorrections?: boolean;
      applyRomanizedHindiDictionary?: boolean;
      hinglishRoutingStrategy?: HinglishRoutingStrategy;
      kokoroVoice?: 'hf_beta' | 'hf_alpha';
      kokoroSpeed?: number;
      kokoroBlendAlpha?: number;
      kokoroDeliveryStyle?: KokoroDeliveryStyle;
      kokoroSentencePause?: number;
      kokoroClausePause?: number;
      diagnosticId?: string | null;
      forceInayaForTest?: boolean;
      inayaOnly?: boolean;
      onDiagnosticAudioChunk?: (audio: Uint8Array, index: number) => void;
      onEngineRoute?: (engine: 'indus' | 'kokoro' | 'webspeech', reason: string) => void;
      onKokoroMetrics?: (metrics: LocalKokoroAudioMetrics) => void;
      onSegmentTiming?: (timing: LocalSpeechSegmentTiming) => void;
      onStart?: () => void;
      onEnd?: () => void;
      onError?: (err: any) => void;
    }
  ): void {
    const localHindiEngine = options?.localHindiEngine === 'indus-inaya' ? 'indus-inaya' : 'kokoro';
    const hasLocalHindi = options?.kokoroHindi === true && (localHindiEngine === 'indus-inaya'
      ? Boolean(window.lunaDesktop?.indus)
      : Boolean(window.lunaDesktop?.kokoro));
    if (!this.synth && !hasLocalHindi) {
      options?.onError?.(new Error('SpeechSynthesis not supported'));
      return;
    }

    this.stopSpeaking();

    const sanitized = this.sanitizeTextForSpeech(text);
    if (!sanitized) {
      options?.onEnd?.();
      return;
    }

    // Split text into natural sentence chunks using punctuation delimiters
    // Supports Hindi purna viram (।), exclamation (!), question mark (?), period (.), and linebreaks
    const detectedChunks = splitSpeechTextForLocalHindiEngine(sanitized, localHindiEngine, {
      applyVerifiedHindiCorrections: options?.applyVerifiedHindiCorrections,
      applyRomanizedHindiDictionary: options?.applyRomanizedHindiDictionary,
      hinglishRoutingStrategy: options?.hinglishRoutingStrategy,
    });
    if ((options?.inayaOnly || (options?.forceInayaForTest && import.meta.env.DEV)) && localHindiEngine === 'indus-inaya') {
      detectedChunks.forEach((segment) => { segment.language = 'hi'; });
    }
    // Inaya's worker is a single long-lived model. Group neighboring Hindi
    // sentences into one streaming request so a response does not restart its
    // inference pipeline at every sentence boundary. English segments stay separate.
    const bounded = hasLocalHindi && localHindiEngine === 'indus-inaya' ? boundInayaSegments(detectedChunks) : detectedChunks;
    const cleanChunks = hasLocalHindi ? groupKokoroHindiSegments(bounded) : bounded;

    if (cleanChunks.length === 0) {
      options?.onEnd?.();
      return;
    }

    this.speechQueue = cleanChunks;
    this.currentQueueIndex = 0;
    this.currentVoiceURI = options?.voiceURI || '';
    this.currentSpeechRate = options?.rate ?? 0.98;
    this.currentSpeechPitch = options?.pitch ?? 1.10;
    this.configureKokoroTuning(options || {});
    this.offlineOnly = options?.offlineOnly === true;
    this.kokoroHindi = hasLocalHindi;
    this.localHindiEngine = localHindiEngine;
    this.kokoroVoice = options?.kokoroVoice === 'hf_alpha' ? 'hf_alpha' : 'hf_beta';
    this.onLocalSegmentTiming = options?.onSegmentTiming || null;
    this.speechDiagnosticId = options?.diagnosticId || null;
    this.onDiagnosticAudioChunk = options?.onDiagnosticAudioChunk || null;
    this.onEngineRouteCallback = options?.onEngineRoute || null;
    this.kokoroRunStartedAt = performance.now();
    this.kokoroLastPlaybackEndedAt = null;
    this.onQueueStartCallback = options?.onStart || null;
    this.onQueueEndCallback = options?.onEnd || null;
    this.hasQueueStarted = false;
    this.onQueueErrorCallback = options?.onError || null;
    this.failedChunks = 0;
    this.totalChunks = this.speechQueue.length;
    this.queueFailureMessage = '';
    speechDiagnostics.setPreparedText(this.speechDiagnosticId, cleanChunks.map((segment) => segment.text).join(' '));
    cleanChunks.forEach((segment, index) => this.recordSpeechDiagnosticSegment(index, segment, options || {}));

    this.isSpeakingActive = true;
    this.isQueueRunning = true;
    this.resetKokoroQueueState();
    this.prefetchKokoroSegments(this.speechRunId);

    this.playNextChunkInQueue();
  }

  /** Starts a browser-voice queue that can accept sentence chunks while text streams in. */
  public beginSpeechStream(options?: {
    voiceURI?: string;
    rate?: number;
    pitch?: number;
    offlineOnly?: boolean;
    kokoroHindi?: boolean;
    localHindiEngine?: 'kokoro' | 'indus-inaya';
    applyVerifiedHindiCorrections?: boolean;
    applyRomanizedHindiDictionary?: boolean;
    hinglishRoutingStrategy?: HinglishRoutingStrategy;
    kokoroVoice?: 'hf_beta' | 'hf_alpha';
    kokoroSpeed?: number;
    kokoroBlendAlpha?: number;
    kokoroDeliveryStyle?: KokoroDeliveryStyle;
    kokoroSentencePause?: number;
    kokoroClausePause?: number;
    diagnosticId?: string | null;
    forceInayaForTest?: boolean;
      inayaOnly?: boolean;
    onDiagnosticAudioChunk?: (audio: Uint8Array, index: number) => void;
    onEngineRoute?: (engine: 'indus' | 'kokoro' | 'webspeech', reason: string) => void;
    onKokoroMetrics?: (metrics: LocalKokoroAudioMetrics) => void;
    onSegmentTiming?: (timing: LocalSpeechSegmentTiming) => void;
    onStart?: () => void;
    onEnd?: () => void;
    onError?: (err: any) => void;
  }): { push: (text: string) => void; finish: () => void; cancel: () => void } {
    this.stopSpeaking();
    const runId = this.speechRunId;
    const localHindiEngine = options?.localHindiEngine === 'indus-inaya' ? 'indus-inaya' : 'kokoro';
    const hasLocalHindi = options?.kokoroHindi === true && (localHindiEngine === 'indus-inaya'
      ? Boolean(window.lunaDesktop?.indus)
      : Boolean(window.lunaDesktop?.kokoro));
    if (!this.synth && !hasLocalHindi) {
      options?.onError?.(new Error('SpeechSynthesis not supported'));
      return { push: () => {}, finish: () => {}, cancel: () => {} };
    }

    this.speechQueue = [];
    this.currentQueueIndex = 0;
    this.currentVoiceURI = options?.voiceURI || '';
    this.currentSpeechRate = options?.rate ?? 0.98;
    this.currentSpeechPitch = options?.pitch ?? 1.10;
    this.configureKokoroTuning(options || {});
    this.offlineOnly = options?.offlineOnly === true;
    this.kokoroHindi = hasLocalHindi;
    this.localHindiEngine = localHindiEngine;
    this.kokoroVoice = options?.kokoroVoice === 'hf_alpha' ? 'hf_alpha' : 'hf_beta';
    this.onLocalSegmentTiming = options?.onSegmentTiming || null;
    this.speechDiagnosticId = options?.diagnosticId || null;
    this.onDiagnosticAudioChunk = options?.onDiagnosticAudioChunk || null;
    this.onEngineRouteCallback = options?.onEngineRoute || null;
    this.kokoroRunStartedAt = performance.now();
    this.kokoroLastPlaybackEndedAt = null;
    this.onQueueStartCallback = options?.onStart || null;
    this.onQueueEndCallback = options?.onEnd || null;
    this.onQueueErrorCallback = options?.onError || null;
    this.hasQueueStarted = false;
    this.failedChunks = 0;
    this.totalChunks = 0;
    this.queueFailureMessage = '';
    this.isSpeakingActive = true;
    this.isQueueRunning = true;
    this.speechStreamOpen = true;

    const isCurrentRun = () => runId === this.speechRunId && this.isQueueRunning;
    const pendingHindi: SpeechTextSegment[] = [];
    const flushHindi = () => {
      if (!pendingHindi.length) return;
      const combined = pendingHindi.map((segment) => segment.text.trim()).filter(Boolean).join(' ');
      pendingHindi.length = 0;
      if (combined) {
        const queuedSegment = { text: combined, language: 'hi' as const };
        this.speechQueue.push(queuedSegment);
        this.recordSpeechDiagnosticSegment(this.speechQueue.length - 1, queuedSegment, options || {});
        this.totalChunks++;
        speechDiagnostics.setPreparedText(this.speechDiagnosticId, this.speechQueue.map((segment) => segment.text).join(' '));
      }
    };
    return {
      push: (text: string) => {
        if (!isCurrentRun() || !text.trim()) return;
        const sanitized = this.sanitizeTextForSpeech(text);
        const ready = splitSpeechTextForLocalHindiEngine(sanitized, this.localHindiEngine, {
          applyVerifiedHindiCorrections: options?.applyVerifiedHindiCorrections,
          applyRomanizedHindiDictionary: options?.applyRomanizedHindiDictionary,
          hinglishRoutingStrategy: options?.hinglishRoutingStrategy,
        });
        if ((options?.inayaOnly || (options?.forceInayaForTest && import.meta.env.DEV)) && this.localHindiEngine === 'indus-inaya') {
          ready.forEach((segment) => { segment.language = 'hi'; });
        }
        if (!ready.length) return;
        const bounded = this.kokoroHindi && this.localHindiEngine === 'indus-inaya' ? boundInayaSegments(ready) : ready;
        for (const segment of bounded) {
          if (!this.kokoroHindi || segment.language !== 'hi') {
            flushHindi();
            this.speechQueue.push(segment);
            this.recordSpeechDiagnosticSegment(this.speechQueue.length - 1, segment, options || {});
            this.totalChunks++;
            continue;
          }
          const hasEarlierAudio = this.currentQueueIndex > 0 || this.speechQueue.length > 0 || pendingHindi.length > 0;
          if (!hasEarlierAudio) {
            this.speechQueue.push(segment);
            this.recordSpeechDiagnosticSegment(this.speechQueue.length - 1, segment, options || {});
            this.totalChunks++;
            continue;
          }
          pendingHindi.push(segment);
          const pendingChars = pendingHindi.reduce((total, item) => total + item.text.length, 0);
          if (pendingHindi.length >= 2 || pendingChars >= 320) flushHindi();
        }
        speechDiagnostics.setPreparedText(this.speechDiagnosticId, this.speechQueue.map((segment) => segment.text).join(' '));
        this.prefetchKokoroSegments(runId);
        this.playNextChunkInQueue();
      },
      finish: () => {
        if (!isCurrentRun()) return;
        flushHindi();
        this.speechStreamOpen = false;
        this.prefetchKokoroSegments(runId);
        this.playNextChunkInQueue();
      },
      cancel: () => {
        if (runId === this.speechRunId) this.stopSpeaking();
      },
    };
  }

  private resetKokoroQueueState(): void {
    for (const entry of this.kokoroReadyByIndex.values()) URL.revokeObjectURL(entry.url);
    this.kokoroPendingByIndex.clear();
    this.kokoroReadyByIndex.clear();
    this.indusReadyByIndex.clear();
    this.indusFinishedIndexes.clear();
    this.indusScheduledUntilByIndex.clear();
    this.indusSchedulingIndexes.clear();
    this.indusPlaybackStartedIndexes.clear();
    this.indusChunkGapsByIndex.clear();
    this.kokoroFailedByIndex.clear();
    this.kokoroSegmentTimings.clear();
    this.kokoroPrefetchCursor = 0;
    this.kokoroRunFailure = '';
  }

  private emitKokoroTiming(index: number, update: Partial<LocalSpeechSegmentTiming>): void {
    const previous = this.kokoroSegmentTimings.get(index) || {
      segment: index + 1,
      provider: this.localHindiEngine === 'indus-inaya' ? 'indus' as const : 'kokoro' as const,
      textReadyMs: null,
      requestStartedMs: null,
      audioReadyMs: null,
      decodeReadyMs: null,
      playbackStartedMs: null,
      playbackEndedMs: null,
      interSegmentGapMs: null,
    };
    const next = { ...previous, ...update };
    this.kokoroSegmentTimings.set(index, next);
    speechDiagnostics.updateTimings(this.speechDiagnosticId, index + 1, {
      textReadyMs: next.textReadyMs,
      requestStartedMs: next.requestStartedMs,
      audioReadyMs: next.audioReadyMs,
      decodeReadyMs: next.decodeReadyMs,
      playbackStartedMs: next.playbackStartedMs,
      playbackEndedMs: next.playbackEndedMs,
      interSegmentGapMs: next.interSegmentGapMs,
    });
    speechDiagnostics.updateSegment(this.speechDiagnosticId, index + 1, {
      ...(next.chunkCount === undefined ? {} : { chunkCount: next.chunkCount }),
      ...(next.sampleRate === undefined ? {} : { sampleRate: next.sampleRate }),
      ...(next.workerFirstAudioMs === undefined ? {} : { workerFirstAudioMs: next.workerFirstAudioMs }),
      ...(next.workerSynthesisMs === undefined ? {} : { workerSynthesisMs: next.workerSynthesisMs }),
      ...(next.interChunkGapCount === undefined ? {} : { interChunkGapCount: next.interChunkGapCount }),
      ...(next.maxInterChunkGapMs === undefined ? {} : { maxInterChunkGapMs: next.maxInterChunkGapMs }),
    });
    this.onLocalSegmentTiming?.({ ...next });
  }

  private recordSpeechDiagnosticSegment(
    zeroBasedIndex: number,
    segment: SpeechTextSegment,
    options: { applyVerifiedHindiCorrections?: boolean; applyRomanizedHindiDictionary?: boolean; hinglishRoutingStrategy?: HinglishRoutingStrategy; forceInayaForTest?: boolean },
  ): void {
    if (!this.speechDiagnosticId) return;
    const usesLocalHindi = this.kokoroHindi && segment.language === 'hi';
    const engine = usesLocalHindi
      ? this.localHindiEngine === 'indus-inaya' ? 'indus' as const : 'kokoro' as const
      : 'webspeech' as const;
    const preparation = prepareSpeechText(segment.text, this.localHindiEngine, options);
    const corrections = preparation.appliedCorrections.map((entry) => entry.source);
    const reason = options.forceInayaForTest && usesLocalHindi
      ? 'Quality-lab test override: the complete utterance is intentionally sent to Inaya.'
      : usesLocalHindi
        ? `Hindi/Hinglish segment; selected local ${this.localHindiEngine === 'indus-inaya' ? 'Inaya' : `Kokoro ${this.kokoroVoice}`}.`
        : segment.language === 'en'
          ? 'English segment; routed to a matching installed Windows SpeechSynthesis voice.'
          : 'No compatible local Hindi bridge was available; matching browser voice required.';
    speechDiagnostics.addSegment(this.speechDiagnosticId, {
      index: zeroBasedIndex + 1,
      text: segment.text,
      language: segment.language,
      engine,
      reason,
      corrections,
    });
    this.onEngineRouteCallback?.(engine, engine === 'webspeech'
      ? `Speech route: installed Windows speech for ${segment.language === 'hi' ? 'Hindi' : 'English'}; matching voice selection pending.`
      : `Speech route: ${engine === 'indus' ? 'Inaya' : `Kokoro ${this.kokoroVoice}`} for ${segment.language === 'hi' ? 'Hindi/Hinglish' : 'English'}${options.forceInayaForTest ? ' (quality-lab test only)' : ''}.`);
  }

  private prefetchKokoroSegments(runId: number): void {
    if (!this.kokoroHindi || !this.isQueueRunning || this.kokoroRunFailure) return;
    if (this.localHindiEngine === 'indus-inaya') {
      this.prefetchIndusSegments(runId);
      return;
    }
    const bridge = typeof window === 'undefined' ? undefined : window.lunaDesktop?.kokoro;
    if (!bridge) return;
    while (this.kokoroPendingByIndex.size + this.kokoroReadyByIndex.size < 2
      && this.kokoroPrefetchCursor < this.speechQueue.length) {
      const index = this.kokoroPrefetchCursor++;
      const segment = this.speechQueue[index];
      if (segment.language !== 'hi') continue;
      const now = Math.max(0, Math.round(performance.now() - this.kokoroRunStartedAt));
      this.emitKokoroTiming(index, { textReadyMs: now, requestStartedMs: now });
      const request = bridge.synthesize(segment.text, {
        voice: this.kokoroVoice,
        speed: this.currentKokoroSpeed,
        blendAlpha: this.kokoroVoice === 'hf_beta' ? this.currentKokoroBlendAlpha : 0,
        sentencePause: this.currentKokoroSentencePause,
        clausePause: this.currentKokoroClausePause,
      }).then((result) => {
        this.kokoroPendingByIndex.delete(index);
        if (runId !== this.speechRunId || !this.isQueueRunning) return;
        this.onKokoroMetrics?.({
          generationMs: result.generationMs,
          durationMs: result.durationMs,
          sampleRate: result.sampleRate,
          phonemeLength: result.phonemeLength,
          peakAmplitude: result.peakAmplitude,
          rmsAmplitude: result.rmsAmplitude,
          clippedSamples: result.clippedSamples,
          leadingSilenceMs: result.leadingSilenceMs,
          trailingSilenceMs: result.trailingSilenceMs,
        });
        const audio = result.audio instanceof Uint8Array ? result.audio : new Uint8Array(result.audio);
        if (audio.length < 44 || result.mimeType !== 'audio/wav') throw new Error('The local Hindi engine returned invalid audio.');
        const audioBuffer = new ArrayBuffer(audio.byteLength);
        new Uint8Array(audioBuffer).set(audio);
        const url = URL.createObjectURL(new Blob([audioBuffer], { type: result.mimeType }));
        this.kokoroReadyByIndex.set(index, { url, durationMs: result.durationMs });
        const readyAt = Math.max(0, Math.round(performance.now() - this.kokoroRunStartedAt));
        this.emitKokoroTiming(index, { audioReadyMs: readyAt });
        if (this.currentQueueIndex === index && !this.activeQueueUtterance) this.playNextChunkInQueue();
      }).catch((error) => {
        this.kokoroPendingByIndex.delete(index);
        if (runId !== this.speechRunId || !this.isQueueRunning) return;
        this.kokoroRunFailure = error instanceof Error ? error.message : 'Local Hindi synthesis failed.';
        this.kokoroFailedByIndex.set(index, this.kokoroRunFailure);
        if (this.currentQueueIndex === index && !this.activeQueueUtterance) this.playNextChunkInQueue();
      }).finally(() => {
        this.kokoroPendingByIndex.delete(index);
        if (runId === this.speechRunId && this.isQueueRunning) this.prefetchKokoroSegments(runId);
      });
      this.kokoroPendingByIndex.set(index, request);
    }
  }

  private prefetchIndusSegments(runId: number): void {
    const bridge = typeof window === 'undefined' ? undefined : window.lunaDesktop?.indus;
    if (!bridge || !this.isQueueRunning || this.kokoroPendingByIndex.size > 0 || this.kokoroRunFailure) return;
    while (this.kokoroPrefetchCursor < this.speechQueue.length) {
      const index = this.kokoroPrefetchCursor++;
      const segment = this.speechQueue[index];
      if (segment.language !== 'hi') continue;
      const startedAt = Math.max(0, Math.round(performance.now() - this.kokoroRunStartedAt));
      this.emitKokoroTiming(index, { textReadyMs: startedAt, requestStartedMs: startedAt });
      let expectedChunkIndex = 0;
      const request = bridge.synthesize(segment.text, (chunk) => {
        if (runId !== this.speechRunId || !this.isQueueRunning) return;
        if (chunk.index !== expectedChunkIndex || chunk.mimeType !== 'audio/wav' || chunk.audio.length < 44) {
          // Preload turns a thrown error into a negative acknowledgement for this
          // request. Subsequent segments must remain eligible for synthesis.
          throw new Error('The local Inaya engine returned audio chunks out of order or in an unsupported format.');
        }
        expectedChunkIndex++;
        if (chunk.index === 0) {
          this.indusChunkGapsByIndex.set(index, { count: 0, maxMs: 0 });
          this.emitKokoroTiming(index, { interChunkGapCount: 0, maxInterChunkGapMs: 0 });
        }
        const decoded = decodeIndusWavPcm16Mono(new Uint8Array(chunk.audio));
        const context = this.getIndusPlaybackContext();
        const audio = context.createBuffer(1, decoded.samples.length, decoded.sampleRate);
        audio.getChannelData(0).set(decoded.samples);
        this.onDiagnosticAudioChunk?.(new Uint8Array(chunk.audio), chunk.index);
        const ready = this.indusReadyByIndex.get(index) || [];
        ready.push(audio);
        this.indusReadyByIndex.set(index, ready);
        const decodedAt = Math.max(0, Math.round(performance.now() - this.kokoroRunStartedAt));
        if (expectedChunkIndex === 1) this.emitKokoroTiming(index, { audioReadyMs: decodedAt });
        this.emitKokoroTiming(index, { decodeReadyMs: decodedAt });
        if (this.currentQueueIndex === index) void this.playIndusSegment(index, segment, runId);
      }).then((result) => {
        if (runId !== this.speechRunId || !this.isQueueRunning) return;
        if (result.chunkCount !== expectedChunkIndex || result.sampleRate !== 24000 || expectedChunkIndex < 1) {
          throw new Error('The local Inaya stream ended before every ordered audio chunk arrived.');
        }
        this.emitKokoroTiming(index, {
          chunkCount: result.chunkCount,
          sampleRate: result.sampleRate,
          workerFirstAudioMs: result.firstAudioMs,
          workerSynthesisMs: result.synthesisMs,
        });
        this.indusFinishedIndexes.add(index);
        if (this.currentQueueIndex === index) void this.playIndusSegment(index, segment, runId);
      }).catch((error) => {
        if (runId !== this.speechRunId || !this.isQueueRunning) return;
        this.kokoroFailedByIndex.set(index, error instanceof Error ? error.message : 'Local Inaya synthesis failed.');
        if (this.currentQueueIndex === index) void this.playIndusSegment(index, segment, runId);
      }).finally(() => {
        if (runId === this.speechRunId && this.isQueueRunning) {
          this.kokoroPendingByIndex.delete(index);
          this.prefetchKokoroSegments(runId);
          this.playNextChunkInQueue();
        }
      });
      this.kokoroPendingByIndex.set(index, request);
      return;
    }
  }

  private playKokoroSegment(index: number, segment: SpeechTextSegment, runId: number): void {
    if (this.localHindiEngine === 'indus-inaya') {
      this.playIndusSegment(index, segment, runId);
      return;
    }
    const ready = this.kokoroReadyByIndex.get(index);
    if (ready) {
      this.kokoroReadyByIndex.delete(index);
      this.startKokoroPlayback(index, segment, runId, ready);
      return;
    }
    if (this.kokoroPendingByIndex.has(index)) return;
    const failed = this.kokoroFailedByIndex.get(index) || this.kokoroRunFailure;
    if (failed) {
      this.kokoroFailedByIndex.delete(index);
      this.failedChunks++;
      this.queueFailureMessage = failed;
      this.currentQueueIndex++;
      this.prefetchKokoroSegments(runId);
      setTimeout(() => this.playNextChunkInQueue(), 0);
      return;
    }
    this.prefetchKokoroSegments(runId);
  }

  private getIndusPlaybackContext(): AudioContext {
    if (this.indusPlaybackContext && this.indusPlaybackContext.state !== 'closed') return this.indusPlaybackContext;
    const AudioContextConstructor = typeof window === 'undefined'
      ? undefined
      : window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextConstructor) throw new Error('This LUNA runtime does not support local audio playback.');
    this.indusPlaybackContext = new AudioContextConstructor();
    return this.indusPlaybackContext;
  }

  private hasIndusSources(index: number): boolean {
    for (const sourceIndex of this.indusActiveSources.values()) if (sourceIndex === index) return true;
    return false;
  }

  private finishIndusSegmentIfDrained(index: number, runId: number): void {
    if (runId !== this.speechRunId || !this.isQueueRunning || this.currentQueueIndex !== index) return;
    if ((this.indusReadyByIndex.get(index)?.length || 0) > 0 || this.hasIndusSources(index)) return;
    const failure = this.kokoroFailedByIndex.get(index);
    const finished = this.indusFinishedIndexes.has(index);
    if (!failure && !finished) return;

    if (this.utteranceWatchdogTimer) clearTimeout(this.utteranceWatchdogTimer);
    this.utteranceWatchdogTimer = null;
    if (failure) {
      this.kokoroFailedByIndex.delete(index);
      this.failedChunks++;
      this.queueFailureMessage = failure;
      speechDiagnostics.updateSegment(this.speechDiagnosticId, index + 1, { status: 'failed' });
    } else {
      this.indusFinishedIndexes.delete(index);
      this.emitKokoroTiming(index, { playbackEndedMs: Math.max(0, Math.round(performance.now() - this.kokoroRunStartedAt)) });
      this.kokoroLastPlaybackEndedAt = performance.now();
      speechDiagnostics.updateSegment(this.speechDiagnosticId, index + 1, { status: 'completed' });
    }
    this.indusScheduledUntilByIndex.delete(index);
    this.indusPlaybackStartedIndexes.delete(index);
    this.currentQueueIndex++;
    this.activeQueueUtterance = this.indusActiveSources.size > 0;
    this.prefetchKokoroSegments(runId);
    queueMicrotask(() => {
      if (runId === this.speechRunId) this.playNextChunkInQueue();
    });
  }

  private async playIndusSegment(index: number, segment: SpeechTextSegment, runId: number): Promise<void> {
    if (runId !== this.speechRunId || !this.isQueueRunning || this.currentQueueIndex !== index
      || this.indusSchedulingIndexes.has(index)) return;
    this.indusSchedulingIndexes.add(index);
    try {
      const context = this.getIndusPlaybackContext();
      if (context.state === 'suspended') await context.resume();
      if (runId !== this.speechRunId || !this.isQueueRunning || this.currentQueueIndex !== index) return;

      const ready = this.indusReadyByIndex.get(index) || [];
      // One short frame can drain while the CPU prepares the next packet.
      // Keep one frame in reserve at startup, and release even a single-frame
      // response as soon as its completion acknowledgement arrives.
      if (!this.indusPlaybackStartedIndexes.has(index) && ready.length === 1
        && ready[0].duration < 0.16 && !this.indusFinishedIndexes.has(index)
        && !this.kokoroFailedByIndex.has(index)) return;
      while (ready.length && runId === this.speechRunId && this.isQueueRunning && this.currentQueueIndex === index) {
        const buffer = ready.shift()!;
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        const now = context.currentTime;
        const previousEnd = this.indusScheduledUntilByIndex.get(index);
        const startAt = previousEnd !== undefined && previousEnd > now ? previousEnd : now + (previousEnd === undefined ? 0.012 : 0.003);
        if (previousEnd !== undefined && startAt > previousEnd) {
          const gapMs = Math.max(0, (startAt - previousEnd) * 1000);
          const previousGap = this.indusChunkGapsByIndex.get(index) || { count: 0, maxMs: 0 };
          const nextGap = { count: previousGap.count + (gapMs >= 8 ? 1 : 0), maxMs: Math.max(previousGap.maxMs, gapMs) };
          this.indusChunkGapsByIndex.set(index, nextGap);
          this.emitKokoroTiming(index, { interChunkGapCount: nextGap.count, maxInterChunkGapMs: nextGap.maxMs });
        }
        source.onended = () => {
          this.indusActiveSources.delete(source);
          try { source.disconnect(); } catch {}
          if (runId !== this.speechRunId || !this.isQueueRunning) return;
          this.activeQueueUtterance = this.hasIndusSources(index);
          void this.playIndusSegment(index, segment, runId);
        };
        source.start(startAt);
        this.indusActiveSources.set(source, index);
        this.indusScheduledUntilByIndex.set(index, startAt + buffer.duration);
        this.activeQueueUtterance = true;

        if (!this.indusPlaybackStartedIndexes.has(index)) {
          this.indusPlaybackStartedIndexes.add(index);
          speechDiagnostics.updateSegment(this.speechDiagnosticId, index + 1, { status: 'playing' });
          const startDelayMs = Math.max(0, Math.round((startAt - context.currentTime) * 1000));
          const playbackStartedMs = Math.max(0, Math.round(performance.now() - this.kokoroRunStartedAt)) + startDelayMs;
          this.emitKokoroTiming(index, {
            playbackStartedMs,
            interSegmentGapMs: this.kokoroLastPlaybackEndedAt === null
              ? null
              : Math.max(0, Math.round(performance.now() + startDelayMs - this.kokoroLastPlaybackEndedAt)),
          });
          if (!this.hasQueueStarted) {
            this.hasQueueStarted = true;
            this.onQueueStartCallback?.();
          }
          this.utteranceWatchdogTimer = setTimeout(
            () => {
              if (runId !== this.speechRunId || !this.isQueueRunning) return;
              this.kokoroFailedByIndex.set(index, 'The local Inaya speech engine stopped responding.');
              void window.lunaDesktop?.indus.cancelAll().catch(() => {});
              for (const [activeSource, sourceIndex] of this.indusActiveSources) {
                if (sourceIndex !== index) continue;
                activeSource.onended = null;
                try { activeSource.stop(); activeSource.disconnect(); } catch {}
                this.indusActiveSources.delete(activeSource);
              }
              this.activeQueueUtterance = false;
              this.finishIndusSegmentIfDrained(index, runId);
            },
            speechSynthesisWatchdogTimeoutMs(segment.text.length),
          );
        }
      }
      if (!ready.length) this.indusReadyByIndex.delete(index);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'LUNA could not play an Inaya audio packet.';
      this.kokoroFailedByIndex.set(index, message);
      for (const [activeSource, sourceIndex] of this.indusActiveSources) {
        if (sourceIndex !== index) continue;
        activeSource.onended = null;
        try { activeSource.stop(); activeSource.disconnect(); } catch {}
        this.indusActiveSources.delete(activeSource);
      }
      this.activeQueueUtterance = false;
    } finally {
      this.indusSchedulingIndexes.delete(index);
      this.finishIndusSegmentIfDrained(index, runId);
    }
  }

  private startKokoroPlayback(
    index: number,
    segment: SpeechTextSegment,
    runId: number,
    ready: { url: string; durationMs: number },
  ): void {
    this.activeQueueUtterance = true;
    const audio = new Audio(ready.url);
    this.kokoroAudio = audio;
    this.kokoroAudioUrl = ready.url;
    let settled = false;
    const clearActive = () => {
      if (this.utteranceWatchdogTimer) clearTimeout(this.utteranceWatchdogTimer);
      this.utteranceWatchdogTimer = null;
      if (this.kokoroAudio === audio) this.kokoroAudio = null;
      if (this.kokoroAudioUrl === ready.url) this.kokoroAudioUrl = '';
      URL.revokeObjectURL(ready.url);
      this.activeQueueUtterance = false;
    };
    const failSegment = (message: string) => {
      if (settled || runId !== this.speechRunId) return;
      settled = true;
      clearActive();
      this.failedChunks++;
      this.queueFailureMessage = message;
      this.currentQueueIndex++;
      this.prefetchKokoroSegments(runId);
      setTimeout(() => this.playNextChunkInQueue(), 70);
    };
    audio.oncanplay = () => {
      if (runId !== this.speechRunId || settled) return;
      this.emitKokoroTiming(index, { decodeReadyMs: Math.max(0, Math.round(performance.now() - this.kokoroRunStartedAt)) });
    };
    audio.onplaying = () => {
      if (runId !== this.speechRunId || settled) return;
      const startedAt = performance.now();
      this.emitKokoroTiming(index, {
        playbackStartedMs: Math.max(0, Math.round(startedAt - this.kokoroRunStartedAt)),
        interSegmentGapMs: this.kokoroLastPlaybackEndedAt === null
          ? null
          : Math.max(0, Math.round(startedAt - this.kokoroLastPlaybackEndedAt)),
      });
      if (this.hasQueueStarted) return;
      this.hasQueueStarted = true;
      this.onQueueStartCallback?.();
    };
    audio.onended = () => {
      if (runId !== this.speechRunId || settled) return;
      settled = true;
      this.emitKokoroTiming(index, { playbackEndedMs: Math.max(0, Math.round(performance.now() - this.kokoroRunStartedAt)) });
      speechDiagnostics.updateSegment(this.speechDiagnosticId, index + 1, { status: 'completed' });
      this.kokoroLastPlaybackEndedAt = performance.now();
      clearActive();
      this.currentQueueIndex++;
      this.prefetchKokoroSegments(runId);
      setTimeout(() => this.playNextChunkInQueue(), 70);
    };
    audio.onerror = () => failSegment('The local Hindi audio segment could not be played.');
    this.utteranceWatchdogTimer = setTimeout(
      () => failSegment('The local Hindi speech engine stopped responding.'),
      speechSynthesisWatchdogTimeoutMs(segment.text.length),
    );
    try {
      const playback = audio.play();
      if (playback && typeof playback.catch === 'function') playback.catch(() => failSegment('Windows blocked playback of the local Hindi audio segment.'));
    } catch {
      failSegment('Windows could not play the local Hindi audio segment.');
    }
  }

  private playNextChunkInQueue(): void {
    if (!this.isQueueRunning) return;
    if (this.activeQueueUtterance || this.waitingForVoiceList) return;
    if (this.currentQueueIndex >= this.speechQueue.length && this.speechStreamOpen) return;
    if (this.currentQueueIndex >= this.speechQueue.length) {
      const hadFailures = this.failedChunks > 0;
      const failed = this.failedChunks;
      const total = this.totalChunks;
      this.isSpeakingActive = false;
      this.isQueueRunning = false;
      this.speechStreamOpen = false;
      this.activeQueueUtterance = false;
      this.speechQueue = [];
      this.currentQueueIndex = 0;
      this.currentVoiceCandidates = [];
      this.currentVoiceAttempt = 0;
      this.resetKokoroQueueState();
      this.onLocalSegmentTiming = null;
      this.onKokoroMetrics = null;
      const endCb = this.onQueueEndCallback;
      const errCb = this.onQueueErrorCallback;
      this.onQueueEndCallback = null;
      this.onQueueErrorCallback = null;
      if (hadFailures) {
        errCb?.({
          failedChunks: failed,
          totalChunks: total,
          message: this.queueFailureMessage || 'One or more local speech segments could not be played.',
        });
      }
      endCb?.();
      this.onDiagnosticAudioChunk = null;
      this.onEngineRouteCallback = null;
      this.speechDiagnosticId = null;
      return;
    }

    const segment = this.speechQueue[this.currentQueueIndex];
    const runId = this.speechRunId;
    if (segment.language === 'hi' && this.kokoroHindi) {
      if (this.localHindiEngine === 'indus-inaya') this.playIndusSegment(this.currentQueueIndex, segment, runId);
      else this.playKokoroSegment(this.currentQueueIndex, segment, runId);
      return;
    }
    if (!this.synth) {
      this.failedChunks++;
      this.queueFailureMessage = 'No compatible local speech engine is available for this language.';
      speechDiagnostics.updateSegment(this.speechDiagnosticId, this.currentQueueIndex + 1, { status: 'failed' });
      this.currentQueueIndex++;
      setTimeout(() => this.playNextChunkInQueue(), 0);
      return;
    }
    const voices = this.synth.getVoices();
    if (!voices.length) {
      this.waitingForVoiceList = true;
      void this.waitForNativeVoices().then((available) => {
        if (runId !== this.speechRunId || !this.isQueueRunning) return;
        this.waitingForVoiceList = false;
        if (!available.length) {
          this.failedChunks++;
          this.queueFailureMessage = `No compatible ${segment.language === 'hi' ? 'Hindi' : 'English'} voice is currently exposed by this browser.`;
          this.currentQueueIndex++;
          speechDiagnostics.updateSegment(this.speechDiagnosticId, this.currentQueueIndex, { status: 'failed' });
        }
        this.playNextChunkInQueue();
      });
      return;
    }

    this.currentVoiceCandidates = getSpeechSynthesisVoiceCandidates(
      voices,
      segment.language,
      this.currentVoiceURI,
      this.offlineOnly,
    );
    this.currentVoiceAttempt = 0;

    if (!this.currentVoiceCandidates.length) {
      this.failedChunks++;
      this.queueFailureMessage = segment.language === 'hi'
        ? `No compatible ${this.offlineOnly ? 'offline ' : ''}Hindi voice is available. Add a Hindi voice in Windows speech settings or choose a connected voice provider.`
        : `No compatible ${this.offlineOnly ? 'offline ' : ''}English voice is available. Add an English voice in Windows speech settings or choose a connected voice provider.`;
      this.currentQueueIndex++;
      speechDiagnostics.updateSegment(this.speechDiagnosticId, this.currentQueueIndex, { status: 'failed' });
      this.playNextChunkInQueue();
      return;
    }

    const attemptVoice = () => {
      if (runId !== this.speechRunId || !this.isQueueRunning) return;
      const voice = this.currentVoiceCandidates[this.currentVoiceAttempt];
      if (!voice) {
        this.failedChunks++;
        this.queueFailureMessage = this.offlineOnly
          ? `Installed ${segment.language === 'hi' ? 'Hindi' : 'English'} speech voices could not play this segment.`
          : `No available ${segment.language === 'hi' ? 'Hindi' : 'English'} speech voice could play this segment.`;
        this.currentQueueIndex++;
        speechDiagnostics.updateSegment(this.speechDiagnosticId, this.currentQueueIndex, { status: 'failed' });
        this.currentVoiceCandidates = [];
        this.currentVoiceAttempt = 0;
        this.playNextChunkInQueue();
        return;
      }

      const utterance = new SpeechSynthesisUtterance(segment.text);
      let settled = false;
      this.activeQueueUtterance = true;
      speechDiagnostics.updateSegment(this.speechDiagnosticId, this.currentQueueIndex + 1, {
        voiceName: voice.name,
        voiceLanguage: voice.lang,
        voiceURI: voice.voiceURI,
        status: 'synthesizing',
        ...(this.currentVoiceAttempt > 0 ? { reason: `Windows voice fallback attempt ${this.currentVoiceAttempt + 1} after an earlier matching voice failed.` } : {}),
      });
      this.onEngineRouteCallback?.('webspeech', this.currentVoiceAttempt > 0
        ? `Voice recovery: an earlier matching Windows voice failed; trying ${voice.name} (${voice.lang}).`
        : `Speech route: ${voice.name} (${voice.lang}) for ${segment.language === 'hi' ? 'Hindi' : 'English'}.`);
      utterance.pitch = this.currentSpeechPitch;
      utterance.rate = this.currentSpeechRate;
      utterance.voice = voice;
      utterance.lang = voice.lang || (segment.language === 'hi' ? 'hi-IN' : 'en-IN');

      const clearAttempt = () => {
        if (this.utteranceWatchdogTimer) clearTimeout(this.utteranceWatchdogTimer);
        this.utteranceWatchdogTimer = null;
        this.removeUtterance(utterance);
      };
      const tryNextVoice = () => {
        if (settled || runId !== this.speechRunId) return;
        settled = true;
        clearAttempt();
        this.activeQueueUtterance = false;
        this.currentVoiceAttempt++;
        setTimeout(attemptVoice, 0);
      };

      utterance.onstart = () => {
        if (runId !== this.speechRunId || settled) return;
        speechDiagnostics.updateSegment(this.speechDiagnosticId, this.currentQueueIndex + 1, { status: 'playing' });
        if (this.hasQueueStarted) return;
        this.hasQueueStarted = true;
        this.onQueueStartCallback?.();
      };

      utterance.onend = () => {
        if (runId !== this.speechRunId || settled) return;
        settled = true;
        speechDiagnostics.updateSegment(this.speechDiagnosticId, this.currentQueueIndex + 1, { status: 'completed' });
        clearAttempt();
        this.activeQueueUtterance = false;
        this.currentQueueIndex++;
        this.currentVoiceCandidates = [];
        this.currentVoiceAttempt = 0;
        setTimeout(() => this.playNextChunkInQueue(), 70); // retain the established natural inter-sentence pause
      };

      utterance.onerror = () => {
        if (runId !== this.speechRunId || settled) return;
        this.queueFailureMessage = this.offlineOnly
          ? 'The installed offline speech voice failed; trying another matching installed voice.'
          : 'The selected browser speech voice failed; trying another matching voice.';
        speechDiagnostics.updateSegment(this.speechDiagnosticId, this.currentQueueIndex + 1, { status: 'synthesizing', reason: this.queueFailureMessage });
        const nextVoice = this.currentVoiceCandidates[this.currentVoiceAttempt + 1];
        if (nextVoice) this.onEngineRouteCallback?.('webspeech', `Voice recovery: current Windows voice failed; trying ${nextVoice.name} (${nextVoice.lang}) for the same language.`);
        // Stops caused by stopSpeaking() change runId first. Any other failure can try
        // the next voice for this language, but never an unrelated-language voice.
        tryNextVoice();
      };

      this.utteranceWatchdogTimer = setTimeout(() => {
        if (settled || runId !== this.speechRunId) return;
        settled = true;
        this.utteranceWatchdogTimer = null;
        this.removeUtterance(utterance);
        this.activeQueueUtterance = false;
        this.queueFailureMessage = 'The local speech engine stopped responding; trying another matching installed voice.';
        speechDiagnostics.updateSegment(this.speechDiagnosticId, this.currentQueueIndex + 1, { status: 'synthesizing', reason: this.queueFailureMessage });
        this.currentVoiceAttempt++;
        try { this.synth?.cancel(); } catch {}
        setTimeout(attemptVoice, 0);
      }, speechSynthesisWatchdogTimeoutMs(segment.text.length));

      this.activeUtterances.push(utterance);
      try {
        this.synth?.speak(utterance);
      } catch {
        tryNextVoice();
      }
    };

    attemptVoice();
  }

  private removeUtterance(u: SpeechSynthesisUtterance): void {
    const idx = this.activeUtterances.indexOf(u);
    if (idx !== -1) this.activeUtterances.splice(idx, 1);
  }

  // --- 3. DIRECT AUTHENTIC REFERENCE AUDIO PLAYER ---

  public async prepareReferenceVoice(): Promise<boolean> {
    if (typeof window === 'undefined') return false;
    if (this.referenceObjectUrl && this.referenceAudio?.src) return true;
    const response = await fetch('/api/reference-voice', {
      headers: await getApiAuthHeaders(),
      cache: 'no-store',
    });
    if (!response.ok) {
      if (response.status === 404) throw new Error('The original reference clip is restricted to its owner and is not configured for this account.');
      throw new Error('The original reference clip could not be loaded.');
    }
    const blob = await response.blob();
    if (!blob.size) throw new Error('The original reference clip is empty.');
    if (!this.referenceAudio) this.referenceAudio = new Audio();
    if (this.referenceObjectUrl) URL.revokeObjectURL(this.referenceObjectUrl);
    this.referenceObjectUrl = URL.createObjectURL(blob);
    this.referenceAudio.src = this.referenceObjectUrl;
    this.referenceAudio.preload = 'auto';
    this.referenceAudio.load();
    return true;
  }

  public clearReferenceVoice(): void {
    this.stopSpeaking();
    if (this.referenceObjectUrl) URL.revokeObjectURL(this.referenceObjectUrl);
    this.referenceObjectUrl = null;
    if (this.referenceAudio) {
      this.referenceAudio.removeAttribute('src');
      this.referenceAudio.load();
    }
  }

  public playReferenceVoice(onEnd?: () => void): void {
    this.stopSpeaking();
    if (!this.referenceAudio) return;
    if (!this.referenceAudio.src) {
      void this.prepareReferenceVoice()
        .then((ready) => { if (ready) this.playReferenceVoice(onEnd); })
        .catch((error) => console.warn('Reference audio unavailable:', error));
      return;
    }

    try {
      this.referenceAudio.currentTime = 0;
      this.isReferencePlaying = true;
      this.isSpeakingActive = true;
      if (onEnd) {
        this.onQueueEndCallback = onEnd;
      }
      this.referenceAudio.play().catch((err) => {
        console.warn('Reference audio autoplay blocked, fallback to TTS:', err);
        this.isReferencePlaying = false;
        this.isSpeakingActive = false;
      });
    } catch (e) {
      console.warn('Reference audio playback error:', e);
    }
  }

  public stopSpeaking(): void {
    if (this.speechDiagnosticId) speechDiagnostics.setStatus(this.speechDiagnosticId, 'cancelled', 'Audio queue stopped or replaced before normal completion.');
    this.speechDiagnosticId = null;
    this.onDiagnosticAudioChunk = null;
    this.onEngineRouteCallback = null;
    this.speechRunId++;
    this.speechStreamOpen = false;
    this.activeQueueUtterance = false;
    this.waitingForVoiceList = false;
    this.currentVoiceCandidates = [];
    this.currentVoiceAttempt = 0;
    if (this.utteranceWatchdogTimer) clearTimeout(this.utteranceWatchdogTimer);
    this.utteranceWatchdogTimer = null;
    // 1. Immediately cancel WebSpeech queue
    if (this.synth) {
      try {
        this.synth.cancel();
      } catch {}
    }
    const cancelLocal = this.kokoroPendingByIndex.size > 0;
    if (this.kokoroAudio) {
      try {
        this.kokoroAudio.pause();
        this.kokoroAudio.removeAttribute('src');
        this.kokoroAudio.load();
      } catch {}
      this.kokoroAudio = null;
    }
    if (this.kokoroAudioUrl) {
      URL.revokeObjectURL(this.kokoroAudioUrl);
      this.kokoroAudioUrl = '';
    }
    for (const source of this.indusActiveSources.keys()) {
      source.onended = null;
      try { source.stop(); source.disconnect(); } catch {}
    }
    this.indusActiveSources.clear();
    this.activeQueueUtterance = false;
    this.resetKokoroQueueState();
    if (cancelLocal && typeof window !== 'undefined') {
      if (this.localHindiEngine === 'indus-inaya') void window.lunaDesktop?.indus.cancelAll().catch(() => {});
      else void window.lunaDesktop?.kokoro.cancelAll().catch(() => {});
    }
    this.speechQueue = [];
    this.currentQueueIndex = 0;
    this.isQueueRunning = false;
    this.activeUtterances = [];
    this.onQueueEndCallback = null;
    this.onQueueErrorCallback = null;
    this.onLocalSegmentTiming = null;

    // 2. Stop reference audio playback if active
    if (this.referenceAudio && !this.referenceAudio.paused) {
      try {
        this.referenceAudio.pause();
        this.referenceAudio.currentTime = 0;
      } catch {}
    }
    this.isReferencePlaying = false;
    this.isSpeakingActive = false;
  }

  public isSpeaking(): boolean {
    return this.isSpeakingActive || this.isReferencePlaying;
  }

  public hasLocalSpeechVoice(): boolean {
    return Boolean(this.synth?.getVoices().some((voice) => voice.localService === true));
  }

  public isListening(): boolean {
    return this.isListeningActive;
  }

  // Public so speechService can share the exact same text cleaning rules
  public sanitizeTextForSpeech(text: string): string {
    return normalizeSpeechUnicode(text
      // Code blocks → short spoken marker
      .replace(/```[\s\S]*?```/g, ' कोड उदाहरण ')
      // Inline code → keep the content
      .replace(/`([^`]+)`/g, '$1')
      // Markdown links → keep the label
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
      // URLs → remove (useless when spoken)
      .replace(/https?:\/\/\S+/g, '')
      // Markdown emphasis / headers / blockquotes
      .replace(/[*_~#>]+/g, '')
      // Remove ALL emojis (they read badly or not at all)
      .replace(
        /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{1F1E6}-\u{1F1FF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}]/gu,
        ''
      )
      // Table pipes → commas
      .replace(/\s*\|\s*/g, ', ')
      // Markdown bullets → spoken-friendly pause
      .replace(/^\s*[-*+]\s+/gm, '')
      // Collapse whitespace
      .replace(/\s+/g, ' ')
      .trim());
  }
}

export const audioService = new AudioService();
