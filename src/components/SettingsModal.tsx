import React, { useState, useEffect, useRef } from 'react';
import { X, Settings, Volume2, Shield, Play, RefreshCw, Smartphone, Heart, Sparkles, UserCheck, AudioWaveform } from 'lucide-react';
import { ConversationStyle, UserProfile, VoiceEngineMode } from '../types';
import { audioService, clearKokoroLocalTuning, readKokoroLocalTuning, saveKokoroLocalTuning, splitSpeechTextForLocalHindiEngine, type LocalKokoroAudioMetrics, type VoiceOption } from '../services/audioService';
import { speechService, type SpeechSegmentTiming } from '../services/speechService';
import {
  KOKORO_DELIVERY_PROFILES,
  PRONUNCIATION_AB_TEST_CASES,
  prepareSpeechText,
  resolveKokoroDelivery,
  saveLocallyVerifiedHindiCorrection,
  type HinglishRoutingStrategy,
  type KokoroDeliveryStyle,
} from '../utils/hindiPronunciation';
import { useDialogAccessibility } from '../hooks/useDialogAccessibility';
import { SETTINGS_CATEGORIES, searchSettings, type SettingsCategory } from '../utils/settingsNavigation';
import { LunaVoicePanel } from './LunaVoicePanel';
import { selectedVoiceOptions } from '../utils/voiceSelection';
import { ProviderCredentialsPanel } from './ProviderCredentialsPanel';
import { getApiAuthHeaders } from '../services/supabaseClient';
import type { VoiceTimelineReadout } from '../utils/voiceTiming';
import type { APP_BUILD_INFO } from '../buildInfo';
import { speechDiagnostics, type SpeechDiagnosticTrace } from '../services/speechDiagnostics';
import { joinIndusWavPcm16MonoPackets } from '../utils/indusAudio';

const BilingualListeningLab = import.meta.env.DEV
  ? React.lazy(() => import('./BilingualListeningLab')) : null;

interface SettingsModalProps {
  isOpen: boolean;
  profile: UserProfile;
  onUpdateProfile: (updates: Partial<UserProfile>) => void;
  onCredentialSummary?: (summary: LunaCredentialSummary) => void;
  onClose: () => void;
  onOpenMemory: () => void;
  onOpenPersona: () => void;
  onOpenAccount?: () => void;
  memoryCount: number;
  memoryEnabled: boolean;
  isWakeLockActive: boolean;
  onToggleWakeLock: () => void;
  performanceMetrics: {
    microphoneStartupMs: number | null;
    lastSpeechActivityMs: number | null;
    speechEndDetectedMs: number | null;
    endpointSilenceMs: number | null;
    transcriptReadyMs: number | null;
    recognitionFinalizeMs: number | null;
    recordingReadyMs: number | null;
    recordingFinalizeMs: number | null;
    requestSubmittedFromMicMs: number | null;
    firstTextFromMicMs: number | null;
    firstSentenceFromMicMs: number | null;
    ttsRequestFromMicMs: number | null;
    audioReadyFromMicMs: number | null;
    playbackStartFromMicMs: number | null;
    completeFromMicMs: number | null;
    geminiFirstTokenMs: number | null;
    geminiCompleteMs: number | null;
    firstTextMs: number | null;
    completeTextMs: number | null;
    ttsAudioReadyMs: number | null;
    firstAudibleMs: number | null;
    totalMs: number | null;
  };
  speechSegmentTimings: SpeechSegmentTiming[];
  voiceTimeline: VoiceTimelineReadout;
  buildInfo: typeof APP_BUILD_INFO;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  profile,
  onUpdateProfile,
  onCredentialSummary,
  onClose, onOpenMemory, onOpenPersona, onOpenAccount, memoryCount, memoryEnabled,
  isWakeLockActive,
  onToggleWakeLock,
  performanceMetrics,
  speechSegmentTimings,
  voiceTimeline,
  buildInfo,
}) => {
  const dialogRef = useDialogAccessibility(isOpen, onClose);
  const [category, setCategory] = useState<SettingsCategory>('general');
  const [visited, setVisited] = useState<Set<SettingsCategory>>(() => new Set(['general']));
  const [query, setQuery] = useState('');
  const contentRef = useRef<HTMLDivElement>(null);
  const openCategory = (id: SettingsCategory) => { setCategory(id); setVisited(current => new Set([...current, id])); contentRef.current?.scrollTo({ top: 0 }); };
  const categories = searchSettings(query);
  const currentCategory = SETTINGS_CATEGORIES.find(item => item.id === category)!;
  const page = (id: SettingsCategory, children: React.ReactNode) => visited.has(id) ? <div key={id} data-settings-page={id} hidden={category !== id} className="settings-page">{children}</div> : null;
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [isPlayingTest, setIsPlayingTest] = useState(false);
  const [voiceTestNotice, setVoiceTestNotice] = useState('');
  const [healthStatus, setHealthStatus] = useState<any>(null);
  const [voiceStatus, setVoiceStatus] = useState<any>(null);
  const [kokoroStatus, setKokoroStatus] = useState<LunaKokoroStatus | null>(null);
  const [indusStatus, setIndusStatus] = useState<LunaIndusStatus | null>(null);
  const [indusPlaybackStatus, setIndusPlaybackStatus] = useState<'not-tested' | 'preparing' | 'playback-event-started' | 'playback-event-finished' | 'stopped' | 'failed'>('not-tested');
  const [indusLastSample, setIndusLastSample] = useState('not run');
  const [inayaCompareOriginal, setInayaCompareOriginal] = useState('LUNA 2.0 तैयार है।');
  const [inayaCompareCandidate, setInayaCompareCandidate] = useState('लूना टू पॉइंट ज़ीरो तैयार है।');
  const [inayaCompareExpression, setInayaCompareExpression] = useState('याय! सच में? ये तो कमाल हो गया!');
  const [inayaLabMetrics, setInayaLabMetrics] = useState<{
    firstAudioChunkMs: number | null;
    firstPlaybackMs: number | null;
    totalPlaybackMs: number | null;
    segmentCount: number;
  } | null>(null);
  const [inayaCorrectionSource, setInayaCorrectionSource] = useState('');
  const [inayaCorrectionCandidate, setInayaCorrectionCandidate] = useState('');
  const [inayaCorrectionHeard, setInayaCorrectionHeard] = useState(false);
  const [inayaCorrectionNotice, setInayaCorrectionNotice] = useState('');
  const [isInayaPreview, setIsInayaPreview] = useState(false);
  const inayaStopRequested = useRef(false);
  const [isCheckingHealth, setIsCheckingHealth] = useState(false);
  const [isReferenceReady, setIsReferenceReady] = useState(false);
  const [referenceClipError, setReferenceClipError] = useState('');
  const [elevenLabsPreviewModel, setElevenLabsPreviewModel] = useState<'eleven_v4_turbo' | 'eleven_flash_v2_5'>('eleven_v4_turbo');
  const [kokoroLabSpeed, setKokoroLabSpeed] = useState(() => readKokoroLocalTuning()?.speed ?? 0.98);
  const [kokoroLabBlend, setKokoroLabBlend] = useState(() => readKokoroLocalTuning()?.blendAlpha ?? 0);
  const [kokoroLabStyle, setKokoroLabStyle] = useState<KokoroDeliveryStyle>(() => readKokoroLocalTuning()?.deliveryStyle ?? 'natural');
  const [kokoroLabText, setKokoroLabText] = useState<'short' | 'long'>('short');
  const [kokoroLabMetrics, setKokoroLabMetrics] = useState<LocalKokoroAudioMetrics | null>(null);
  const [kokoroTuningSaved, setKokoroTuningSaved] = useState(() => Boolean(readKokoroLocalTuning()));
  const [speechTraceEnabled, setSpeechTraceEnabled] = useState(() => speechDiagnostics.isEnabled());
  const [speechTraces, setSpeechTraces] = useState<SpeechDiagnosticTrace[]>(() => speechDiagnostics.snapshot());
  const [latestInayaCapture, setLatestInayaCapture] = useState<{ wavUrl: string; metadataUrl: string; label: string } | null>(null);
  const capturedInayaPackets = useRef<Uint8Array[]>([]);
  const capturedInayaBytes = useRef(0);
  const inayaCaptureLimitReached = useRef(false);

  useEffect(() => {
    if (!isOpen) return;
    let mounted = true;
    const updateVoices = (list: VoiceOption[]) => {
      if (mounted) setVoices(list);
    };
    const unsubscribeVoices = audioService.subscribeToVoiceChanges(updateVoices);
    void audioService.getAvailableVoices().then(updateVoices).catch(() => updateVoices([]));
    checkBackendHealth();
    const savedTuning = readKokoroLocalTuning();
    setKokoroLabSpeed(savedTuning?.speed ?? profile.speechRate);
    setKokoroLabBlend(savedTuning?.blendAlpha ?? 0);
    setKokoroLabStyle(savedTuning?.deliveryStyle ?? 'natural');
    setKokoroTuningSaved(Boolean(savedTuning));
    if (window.lunaDesktop?.kokoro) {
      void window.lunaDesktop.kokoro.getStatus().then((status) => {
        if (mounted) setKokoroStatus(status);
      }).catch(() => {
        if (mounted) setKokoroStatus(null);
      });
    } else {
      setKokoroStatus(null);
    }
    if (window.lunaDesktop?.indus) {
      void window.lunaDesktop.indus.getStatus().then((status) => {
        if (mounted) setIndusStatus(status);
      }).catch(() => {
        if (mounted) setIndusStatus(null);
      });
    } else {
      setIndusStatus(null);
    }
    setReferenceClipError('');
    return () => {
      mounted = false;
      unsubscribeVoices();
    };
  }, [isOpen]);

  useEffect(() => speechDiagnostics.subscribe(() => {
    setSpeechTraceEnabled(speechDiagnostics.isEnabled());
    setSpeechTraces(speechDiagnostics.snapshot());
  }), []);

  useEffect(() => () => {
    if (latestInayaCapture) {
      URL.revokeObjectURL(latestInayaCapture.wavUrl);
      URL.revokeObjectURL(latestInayaCapture.metadataUrl);
    }
  }, [latestInayaCapture]);

  const checkBackendHealth = async () => {
    setIsCheckingHealth(true);
    try {
      const res = await fetch('/api/health?probe=0', { cache: 'no-store' });
      const data = await res.json();
      setHealthStatus(data);
    } catch (e: any) {
      setHealthStatus({ status: 'offline', error: e.message });
    }
    try {
      const res = await fetch('/api/voice-status', { headers: await getApiAuthHeaders() });
      const data = await res.json();
      setVoiceStatus(data);
    } catch {
      setVoiceStatus(null);
    }
    setIsCheckingHealth(false);
  };

  if (!isOpen) return null;

  const localHindiVoice = voices.find((voice) => voice.isHindi && voice.isLocal);
  const localEnglishVoice = voices.find((voice) => voice.lang.toLowerCase().startsWith('en') && voice.isLocal);

  const handleLocalSpeechTest = (text: string, label: string) => {
    setIsPlayingTest(true);
    setVoiceTestNotice(`Testing installed local ${label} speech… No cloud voice request will be sent.`);
    speechService.speak(text, {
      engine: 'offline',
      fallbackEngine: 'offline',
      voiceURI: profile.preferredVoiceURI,
      kokoroVoice: profile.localHindiVoice || 'hf_beta',
      localHindiEngine: profile.localHindiEngine || 'indus-inaya',
      rate: profile.speechRate,
      pitch: profile.speechPitch,
      onEngineUsed: (engine) => setVoiceTestNotice(engine === 'indus'
        ? 'Using local Inaya for Hindi/Hinglish. Please confirm that you hear sound.'
        : engine === 'kokoro'
          ? 'Using the local Kokoro Hindi voice. Please confirm that you hear sound.'
        : `Using installed local speech for ${label}. Please confirm that you hear sound.`),
      onStart: () => setVoiceTestNotice(`Local ${label} playback event started. Confirm by listening; LUNA cannot detect physical speaker output.`),
      onEnd: () => {
        setIsPlayingTest(false);
        setVoiceTestNotice((current) => current.startsWith(`Local ${label} speech failed:`)
          ? current
          : current.includes('playback event started')
            ? `${current} Playback finished.`
            : `Local ${label} speech test finished. Confirm whether you heard sound.`);
      },
      onError: (info) => setVoiceTestNotice(`Local ${label} speech failed: ${info.message}`),
    });
  };

  const handleLongLocalSpeechTest = () => handleLocalSpeechTest(
    'पहला वाक्य, आवाज़ जाँच शुरू होती है। दूसरा वाक्य, यह लंबी हिंदी परीक्षा है। तीसरा वाक्य, हर हिस्सा क्रम से सुनाई देना चाहिए। चौथा वाक्य, बीच में रुकावट नहीं होनी चाहिए। पाँचवाँ वाक्य, अब आधा परीक्षण पूरा हुआ। Sixth sentence, the English voice should handle this sentence. Seventh sentence, the playback should continue without freezing. Eighth sentence, there should be no overlapping speech. Ninth sentence, the queue should preserve every segment. Tenth sentence, the long speech test is complete.',
    '10-sentence Hindi and English',
  );

  const stopLocalSpeechTest = () => {
    speechService.stop();
    setIsPlayingTest(false);
    setIndusPlaybackStatus('stopped');
    setVoiceTestNotice('Local speech test stopped by the user.');
  };

  const refreshKokoroStatus = async () => {
    try {
      const status = await window.lunaDesktop?.kokoro.getStatus();
      if (status) setKokoroStatus(status);
    } catch {
      // The preview result below carries the user-facing failure category.
    }
  };

  const handleKokoroHindiPreview = () => {
    if (!window.lunaDesktop?.kokoro) {
      setVoiceTestNotice('Local Kokoro speech is available only in the LUNA Windows desktop development app.');
      return;
    }
    setIsPlayingTest(true);
    setVoiceTestNotice('Starting the local Kokoro Hindi voice. No cloud TTS or API key is used.');
    speechService.speak('अरे, नमस्ते! आज का दिन कैसा रहा? चलो, आराम से बताओ—मैं सुन रही हूँ।', {
      engine: 'offline',
      fallbackEngine: 'offline',
      localHindiEngine: 'kokoro',
      kokoroVoice: profile.localHindiVoice || 'hf_beta',
      rate: profile.speechRate,
      pitch: profile.speechPitch,
      onEngineUsed: (engine, reason) => {
        if (engine === 'kokoro') setVoiceTestNotice('Kokoro ' + (profile.localHindiVoice || 'hf_beta') + ' is selected for Hindi. ' + (reason || ''));
      },
      onStart: () => setVoiceTestNotice('Local Hindi playback event started. Please confirm whether you hear it through your speakers.'),
      onEnd: () => {
        setIsPlayingTest(false);
        setVoiceTestNotice((current) => current.startsWith('Local Hindi playback event started')
          ? current + ' Playback finished.'
          : 'Local Hindi test finished. Confirm whether you heard sound.');
        void refreshKokoroStatus();
      },
      onError: (info) => {
        setIsPlayingTest(false);
        setVoiceTestNotice('Kokoro Hindi test failed: ' + info.message);
        void refreshKokoroStatus();
      },
    });
  };

  const refreshIndusStatus = async () => {
    try {
      const status = await window.lunaDesktop?.indus.getStatus();
      if (status) setIndusStatus(status);
    } catch {
      // The voice test notice reports the actionable failure.
    }
  };

  const runInayaLocalSample = (
    text: string,
    label: string,
    applyVerifiedHindiCorrections = true,
    hinglishRoutingStrategy: HinglishRoutingStrategy = 'keep-hinglish',
    applyRomanizedHindiDictionary = true,
    forceInayaForTest = false,
  ) => {
    if (!window.lunaDesktop?.indus) {
      setVoiceTestNotice('The local Inaya voice is available only in the LUNA Windows source-development app.');
      return;
    }
    let previewFailed = false;
    const previewStartedAt = performance.now();
    let firstAudioChunkMs: number | null = null;
    let latestSegmentTiming: SpeechSegmentTiming | null = null;
    capturedInayaPackets.current = [];
    capturedInayaBytes.current = 0;
    inayaCaptureLimitReached.current = false;
    if (latestInayaCapture) {
      URL.revokeObjectURL(latestInayaCapture.wavUrl);
      URL.revokeObjectURL(latestInayaCapture.metadataUrl);
      setLatestInayaCapture(null);
    }
    inayaStopRequested.current = false;
    setIsInayaPreview(true);
    setIndusLastSample(label);
    setIsPlayingTest(true);
    setIndusPlaybackStatus('preparing');
    setInayaLabMetrics({ firstAudioChunkMs: null, firstPlaybackMs: null, totalPlaybackMs: null, segmentCount: 0 });
    const testSegments = splitSpeechTextForLocalHindiEngine(text, 'indus-inaya', {
      applyVerifiedHindiCorrections,
      applyRomanizedHindiDictionary,
      hinglishRoutingStrategy,
    });
    if (forceInayaForTest) testSegments.forEach((segment) => { segment.language = 'hi'; });
    const routeLabel = [...new Set(testSegments.map((segment) => segment.language === 'hi' ? 'Inaya' : 'installed Windows speech'))]
      .join(' + ') || 'local speech';
    setVoiceTestNotice(`Preparing the ${label} sample through ${routeLabel}${forceInayaForTest ? ' (quality-lab-only route)' : ''}. No cloud TTS or API key is used.`);
    speechService.speak(text, {
      engine: 'offline',
      fallbackEngine: 'offline',
      localHindiEngine: 'indus-inaya',
      applyVerifiedHindiCorrections,
      applyRomanizedHindiDictionary,
      hinglishRoutingStrategy,
      forceInayaForTest,
      rate: profile.speechRate,
      pitch: profile.speechPitch,
      onEngineUsed: () => setVoiceTestNotice(`${routeLabel} is generating the local ${label} sample.`),
      onStart: () => {
        const firstPlaybackMs = Math.round(performance.now() - previewStartedAt);
        setIndusPlaybackStatus('playback-event-started');
        setInayaLabMetrics((current) => current ? { ...current, firstPlaybackMs } : current);
        setVoiceTestNotice(`${routeLabel} playback event started. Confirm physical sound by listening; LUNA cannot detect speaker output.`);
      },
      onEnd: () => {
        const totalPlaybackMs = Math.round(performance.now() - previewStartedAt);
        setIsPlayingTest(false);
        setIsInayaPreview(false);
        setInayaLabMetrics((current) => current ? { ...current, firstAudioChunkMs, totalPlaybackMs } : current);
        // SpeechService deliberately emits onEnd after reporting failed segments.
        // Keep the preview status truthful instead of replacing a failure with success.
        if (previewFailed || inayaStopRequested.current) return;
        setIndusPlaybackStatus('playback-event-finished');
        let captureExportError = '';
        if (inayaCaptureLimitReached.current) {
          captureExportError = 'Playback completed, but the audio sample exceeded the 64 MB local export limit and was not saved.';
        } else if (capturedInayaPackets.current.length && testSegments.every((segment) => segment.language === 'hi')) {
          try {
            const wav = joinIndusWavPcm16MonoPackets(capturedInayaPackets.current);
            const traceList = speechDiagnostics.snapshot();
            const candidateTrace = traceList[traceList.length - 1] || null;
            const trace = speechDiagnostics.isEnabled() && candidateTrace?.originalText === text ? candidateTrace : null;
            const wavArrayBuffer = new ArrayBuffer(wav.byteLength);
            new Uint8Array(wavArrayBuffer).set(wav);
            const wavUrl = URL.createObjectURL(new Blob([wavArrayBuffer], { type: 'audio/wav' }));
            const metadataUrl = URL.createObjectURL(new Blob([JSON.stringify({
              label,
              capturedAt: new Date().toISOString(),
              originalInput: text,
              speechPreparedInput: testSegments.map((segment) => segment.text).join(' '),
              route: routeLabel,
              segmentation: testSegments,
              workerTiming: latestSegmentTiming ? {
                firstAudioMs: latestSegmentTiming.workerFirstAudioMs ?? null,
                synthesisMs: latestSegmentTiming.workerSynthesisMs ?? null,
                audioChunkCount: latestSegmentTiming.chunkCount ?? capturedInayaPackets.current.length,
                sampleRate: latestSegmentTiming.sampleRate ?? 24000,
                playbackStartedMs: latestSegmentTiming.playbackStartedMs,
                playbackEndedMs: latestSegmentTiming.playbackEndedMs,
                maxInterChunkGapMs: latestSegmentTiming.maxInterChunkGapMs ?? null,
                interChunkGapCount: latestSegmentTiming.interChunkGapCount ?? 0,
              } : { audioChunkCount: capturedInayaPackets.current.length, sampleRate: 24000 },
              playbackEvent: 'completed',
              physicalSpeakerOutput: 'not verified by the application; owner listening confirmation required',
              trace,
            }, null, 2)], { type: 'application/json' }));
            const safeLabel = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'sample';
            setLatestInayaCapture({ wavUrl, metadataUrl, label: safeLabel });
          } catch (error) {
            captureExportError = error instanceof Error ? `Audio capture export failed: ${error.message}` : 'Audio capture export failed.';
          }
        } else if (capturedInayaPackets.current.length) {
          captureExportError = 'Playback finished through more than one engine. Inaya packets are not exported as if they were the complete mixed-engine answer.';
        }
        setVoiceTestNotice((current) => captureExportError
          ? `${current.includes('playback event started') ? `${current} Playback finished. ` : ''}${captureExportError}`
          : current.includes('playback event started')
            ? current + ' Playback finished.'
            : `Local ${label} test finished. Confirm whether you heard sound.`);
        void refreshIndusStatus();
      },
      onError: (info) => {
        previewFailed = true;
        setIsPlayingTest(false);
        setIsInayaPreview(false);
        setIndusPlaybackStatus('failed');
        setVoiceTestNotice(`Local ${label} test failed: ${info.message}`);
        void refreshIndusStatus();
      },
      onSegmentTiming: (timing) => {
        latestSegmentTiming = timing;
        if (firstAudioChunkMs === null && timing.audioReadyMs !== null && Number.isFinite(timing.audioReadyMs)) {
          firstAudioChunkMs = timing.audioReadyMs;
        }
        setInayaLabMetrics((current) => current ? {
          ...current,
          firstAudioChunkMs,
          segmentCount: Math.max(current.segmentCount, timing.segment),
        } : current);
      },
      onDiagnosticAudioChunk: (audio) => {
        const packet = new Uint8Array(audio);
        if (capturedInayaBytes.current + packet.byteLength > 64 * 1024 * 1024) {
          inayaCaptureLimitReached.current = true;
          return;
        }
        capturedInayaBytes.current += packet.byteLength;
        capturedInayaPackets.current.push(packet);
      },
    });
  };

  const saveInayaLabCorrection = () => {
    try {
      saveLocallyVerifiedHindiCorrection({
        source: inayaCorrectionSource,
        language: 'hi',
        speechRepresentation: inayaCorrectionCandidate,
        reason: 'Selected by the owner after listening to the original and candidate Inaya samples.',
        evidence: 'Owner-confirmed A/B listening result saved in this development profile.',
      });
      setInayaCorrectionNotice('Saved to this development profile. It affects speech-only Inaya preparation here; visible chat text is unchanged.');
      setInayaCorrectionHeard(false);
    } catch (error) {
      setInayaCorrectionNotice(error instanceof Error ? error.message : 'The correction could not be saved.');
    }
  };

  const stopInayaPreview = () => {
    inayaStopRequested.current = true;
    speechService.stop();
    setIsPlayingTest(false);
    setIsInayaPreview(false);
    setIndusPlaybackStatus('stopped');
    setVoiceTestNotice('Local speech stopped by the user.');
    void refreshIndusStatus();
  };

  const handleInayaHindiPreview = () => runInayaLocalSample(
    'अरे वाह! आज मेरा पूरा दिन busy था, लेकिन अब थोड़ा relax करके तुमसे बात कर रही हूँ।',
    'Hindi and Hinglish preview',
  );

  const inayaQualityTests = [
    { label: 'Common Hindi words', text: 'नमस्ते, धन्यवाद, बिल्कुल, ज़रूर, क्योंकि, सचमुच, खूबसूरत, मज़ेदार, शानदार, परेशानी, कोशिश, समझना, महसूस, जानकारी, बातचीत, भविष्य, अनुभव और ज़िम्मेदारी।' },
    { label: 'Everyday Hindi', text: 'अच्छा सुनो, मुझे बताओ, क्या हुआ? कोई बात नहीं। मैं समझ रही हूँ। चलो करते हैं। तुम परेशान मत हो। मुझे यह अच्छा लगा।' },
    { label: 'English loanwords in Hindi', text: 'आज online mood, feature, settings, application, microphone, notification, Bluetooth, Internet, update, download, upload, message, response, conversation, assistant, technology, natural emotion, pronunciation, software, computer, memory, developer और project पर बात करेंगे।' },
    { label: 'Technical names in Hindi', text: 'Gemini API, Electron, Python, JavaScript, React, Windows, Android, LUNA 2.0, text-to-speech और speech recognition को इस project में test करते हैं।' },
    { label: 'Seven Hinglish examples', text: 'आज हम LUNA का नया feature test करेंगे। तुम्हारा online status अभी active है। Settings में जाकर microphone permission enable करो। Gemini ने अच्छा response दिया है। आज मेरा mood बहुत अच्छा है। मैं तुम्हारी conversation याद रख सकती हूँ। इस application में नया update available है।' },
    { label: 'English sentence routing', text: 'Hello! How was your day? I am happy to talk to you. Let’s work on this project together. Your application is ready. I understand what you are saying.' },
    { label: 'English targets · original spelling', text: 'Aarav says hehehe. The word interest matters. I am really interested in this beautiful, comfortable application.' },
    { label: 'Numbers, amounts and dates', text: '5 दिसंबर 2026 को शाम 7:30 बजे meeting है। कुल कीमत 2,800 रुपये है और 15% discount मिलेगा। LUNA 2.0.1 का update भी तैयार है।' },
    { label: 'Long Hindi · six sentences', text: 'मैं तुम्हारी बात ध्यान से सुन रही हूँ। चलो, पहले समस्या को आराम से समझते हैं। इसके बाद हम एक-एक करके सही विकल्प देखेंगे। अगर कोई शब्द या जानकारी साफ न हो, तो मैं तुमसे पूछूँगी। तुम्हें जल्दी करने की ज़रूरत नहीं है। हम मिलकर इसे अच्छे से हल कर लेंगे।' },
    { label: 'Warm conversational Hindi', text: 'अरे वाह, ये तो बहुत अच्छी खबर है! बताओ ना, आगे क्या हुआ? मैं तुम्हारी बात ध्यान से सुन रही हूँ।' },
    { label: 'Playful expression wording · lab comparison', text: inayaCompareExpression },
  ];
  const inayaPreparedPreview = (
    text: string,
    applyVerifiedHindiCorrections = true,
    applyRomanizedHindiDictionary = true,
    hinglishRoutingStrategy: HinglishRoutingStrategy = 'keep-hinglish',
  ) => prepareSpeechText(text, 'indus-inaya', {
    applyVerifiedHindiCorrections,
    applyRomanizedHindiDictionary,
    hinglishRoutingStrategy,
  }).segments.map((segment) => `${segment.language.toUpperCase()} → ${segment.route}: ${segment.text}`).join('\n');
  const inayaForcedPreview = (
    text: string,
    applyVerifiedHindiCorrections = false,
    applyRomanizedHindiDictionary = false,
  ) => prepareSpeechText(text, 'indus-inaya', {
    applyVerifiedHindiCorrections,
    applyRomanizedHindiDictionary,
  }).segments.map((segment) => 'HI → Inaya (quality-lab-only forced route): ' + segment.text).join('\n');
  const inayaConsistencyEnglish = 'Hello, how are you? I am really glad we are talking today.';
  const inayaConsistencyMixed = 'नमस्ते, I am really glad we are talking today.';
  const inayaConsistencyClauses = 'नमस्ते। I am really glad we are talking today.';
  const inayaTargetOriginal = 'Aarav says hehehe. The word interest matters. I am really interested in this beautiful, comfortable application.';
  const inayaTargetCandidate = 'आरव says हे हे हे. The word interest matters. I am really interested in this beautiful, comfortable application.';
  const inayaSourceAnalysis = prepareSpeechText(inayaCompareOriginal, 'indus-inaya', {
    applyVerifiedHindiCorrections: false,
    applyRomanizedHindiDictionary: false,
  });
  const inayaPreparedAnalysis = prepareSpeechText(inayaCompareOriginal, 'indus-inaya');
  const inayaClauseAnalysis = prepareSpeechText(inayaCompareOriginal, 'indus-inaya', {
    hinglishRoutingStrategy: 'split-by-script',
  });
  const canRunInayaQualityLab = import.meta.env.DEV && Boolean(window.lunaDesktop?.indus);

  const shortKokoroSample = 'नमस्ते! आज आपका दिन कैसा रहा? मैं आपसे बात करके बहुत खुश हूँ।';
  const longKokoroSample = 'नमस्ते! आज का दिन थोड़ा व्यस्त रहा, लेकिन अब आपसे बात करके अच्छा लग रहा है। अगर कुछ खास हुआ हो तो आराम से बताइए, मैं ध्यान से सुन रही हूँ। हम चाहें तो हल्की-फुल्की बातें कर सकते हैं या किसी जरूरी काम की योजना बना सकते हैं। बीच-बीच में थोड़ा पानी पीना और अपने लिए समय निकालना भी याद रखिए। आपकी छोटी-छोटी जीत भी मायने रखती है, इसलिए आज की एक अच्छी बात जरूर सोचिए। मैं यहीं हूँ, और हम अगला कदम साथ में तय कर सकते हैं।';

  const previewKokoroVariant = (variant: 'selected' | 'baseline' | 'alpha' | 'blend90' | 'blend80') => {
    if (!window.lunaDesktop?.kokoro) {
      setVoiceTestNotice('The Kokoro comparison lab is available in the LUNA Windows development app only.');
      return;
    }
    const isBaseline = variant === 'baseline';
    const voice = variant === 'alpha' || (variant === 'selected' && profile.localHindiVoice === 'hf_alpha') ? 'hf_alpha' : 'hf_beta';
    const blendAlpha = variant === 'blend90' ? 0.10 : variant === 'blend80' ? 0.20 : isBaseline || variant === 'alpha' ? 0 : kokoroLabBlend;
    const speed = isBaseline || variant !== 'selected' ? 0.98 : kokoroLabSpeed;
    const style: KokoroDeliveryStyle = isBaseline || variant !== 'selected' ? 'natural' : kokoroLabStyle;
    const delivery = resolveKokoroDelivery(speed, style);
    const appliedBlendAlpha = variant === 'selected' && profile.localHindiVoice === 'hf_alpha' ? 0 : blendAlpha;
    setIsPlayingTest(true);
    setKokoroLabMetrics(null);
    setVoiceTestNotice(`Generating ${variant === 'selected' ? 'selected tuning' : variant} with the local model…`);
    speechService.speak(kokoroLabText === 'long' ? longKokoroSample : shortKokoroSample, {
      engine: 'offline',
      fallbackEngine: 'offline',
      localHindiEngine: 'kokoro',
      kokoroVoice: voice,
      kokoroSpeed: delivery.speed,
      kokoroBlendAlpha: appliedBlendAlpha,
      kokoroDeliveryStyle: style,
      kokoroSentencePause: delivery.sentencePause,
      kokoroClausePause: delivery.clausePause,
      onKokoroMetrics: setKokoroLabMetrics,
      onEngineUsed: () => setVoiceTestNotice(`Local Kokoro ${voice}${appliedBlendAlpha ? ` · ${Math.round((1 - appliedBlendAlpha) * 100)}/${Math.round(appliedBlendAlpha * 100)} beta/alpha blend` : ''} · preparing playback.`),
      onStart: () => setVoiceTestNotice('Playback event started. Please listen to judge the voice; LUNA cannot verify sound at your speakers.'),
      onEnd: () => {
        setIsPlayingTest(false);
        setVoiceTestNotice('Playback event finished. Compare it by listening; quality has not been approved automatically.');
      },
      onError: (info) => {
        setIsPlayingTest(false);
        setVoiceTestNotice(`Local Kokoro comparison failed: ${info.message}`);
      },
    });
  };

  const saveKokoroLabTuning = () => {
    saveKokoroLocalTuning({ version: 1, speed: kokoroLabSpeed, blendAlpha: profile.localHindiVoice === 'hf_alpha' ? 0 : kokoroLabBlend, deliveryStyle: kokoroLabStyle });
    setKokoroTuningSaved(true);
    setVoiceTestNotice('Hindi voice tuning saved on this device. The selected voice remains ' + (profile.localHindiVoice || 'hf_beta') + '.');
  };

  const restoreKokoroOriginal = () => {
    clearKokoroLocalTuning();
    setKokoroLabSpeed(profile.speechRate);
    setKokoroLabBlend(0);
    setKokoroLabStyle('natural');
    setKokoroTuningSaved(false);
    setVoiceTestNotice('Restored original local settings: selected voice unchanged, no blend, Natural pacing.');
  };

  const handleTestHindi = () => {
    setIsPlayingTest(true);
    setVoiceTestNotice('Preparing voice playback…');
    // Route through the REAL voice engine (Gemini TTS / cloned voice → browser fallback),
    // not raw browser SpeechSynthesis, so the test reflects what LUNA actually sounds like.
    speechService.speak(
      'हेलो! सुन रहे हो मुझे? मैं हूँ लूना... तुम्हारी एक ऐसी साथी जो सिर्फ तुम्हारे सवालों के जवाब देने के लिए नहीं, बल्कि तुम्हारी बातों को समझने के लिए भी यहाँ है।',
      {
        ...selectedVoiceOptions(profile),
        onStart: () => setVoiceTestNotice((current) => `${current === 'Preparing voice playback…' ? '' : `${current} `}Playback started. Check your selected speaker.`.trim()),
        onEnd: () => {
          setIsPlayingTest(false);
          setVoiceTestNotice((current) => current || 'Voice test finished. Confirm by listening; LUNA cannot detect physical speaker output.');
        },
        onError: (info) => {
          setIsPlayingTest(false);
          setVoiceTestNotice(`Hindi voice test failed: ${info.message}`);
        },
        onEngineUsed: (engine, reason) => {
          if (engine === 'webspeech') setVoiceTestNotice(`Using browser speech: ${reason || 'Gemini voice unavailable'}.`);
          else if (reason) setVoiceTestNotice(reason);
        },
      }
    );
  };

  const handleTestEnglish = () => {
    setIsPlayingTest(true);
    setVoiceTestNotice('Preparing voice playback…');
    speechService.speak(
      "Hello! Can you hear me? I'm Luna... a companion here not just to answer your questions, but to genuinely understand you.",
      {
        ...selectedVoiceOptions(profile),
        onStart: () => setVoiceTestNotice((current) => `${current === 'Preparing voice playback…' ? '' : `${current} `}Playback started. Check your selected speaker.`.trim()),
        onEnd: () => {
          setIsPlayingTest(false);
          setVoiceTestNotice((current) => current || 'Voice test finished. Confirm by listening; LUNA cannot detect physical speaker output.');
        },
        onError: (info) => {
          setIsPlayingTest(false);
          setVoiceTestNotice(`English voice test failed: ${info.message}`);
        },
        onEngineUsed: (engine, reason) => {
          if (engine === 'webspeech') setVoiceTestNotice(`Using browser speech: ${reason || 'Gemini voice unavailable'}.`);
          else if (reason) setVoiceTestNotice(reason);
        },
      }
    );
  };

  const handleElevenLabsPreview = (language: 'hindi' | 'hinglish' | 'english') => {
    const samples = {
      hindi: 'नमस्ते Aarav, आज तुम्हारा दिन कैसा रहा? अगर मन हो तो मुझे बताओ, मैं सुन रही हूँ।',
      hinglish: 'Hey Aarav, aaj ka plan kya hai? Chill scene hai ya full focus mode?',
      english: "Hey Aarav, how is your day going? I'm here whenever you want to talk.",
    };
    setIsPlayingTest(true);
    setVoiceTestNotice(`Testing ElevenLabs ${elevenLabsPreviewModel} in ${language}…`);
    speechService.speak(samples[language], {
      engine: 'elevenlabs',
      modelId: elevenLabsPreviewModel,
      strictProvider: true,
      onStart: () => setVoiceTestNotice(`ElevenLabs ${elevenLabsPreviewModel} playback started. Please listen to the result.`),
      onEnd: () => setIsPlayingTest(false),
      onError: (info) => {
        setIsPlayingTest(false);
        setVoiceTestNotice(`ElevenLabs preview failed: ${info.message}`);
      },
      onEngineUsed: (engine, reason) => {
        if (engine === 'elevenlabs') setVoiceTestNotice(`Using ElevenLabs ${elevenLabsPreviewModel}. ${reason || ''}`.trim());
      },
    });
  };

  const applyVoicePreset = (pitch: number, rate: number) => {
    onUpdateProfile({ speechPitch: pitch, speechRate: rate });
    speechService.speak('हाँ सुन रही हूँ! यह आवाज़ बहुत प्यारी और नैचुरल है ना?', {
      engine: 'offline',
      fallbackEngine: 'offline',
      localHindiEngine: profile.localHindiEngine || 'indus-inaya',
      kokoroVoice: profile.localHindiVoice || 'hf_beta',
      pitch,
      rate,
    });
  };

  const isSpeechRecSupported = audioService.isSpeechRecognitionSupported();

  return (
    <div className="luna-dialog-backdrop">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="settings-title" tabIndex={-1} className="luna-settings-dialog">
        <header className="settings-header"><div><p className="luna-eyebrow">YOUR COMPANION, YOUR WAY</p><h2 id="settings-title">Settings</h2></div><button type="button" onClick={onClose} aria-label="Close settings" className="luna-icon-button"><X size={20} /></button></header>
        <div className="settings-layout">
          <aside className="settings-navigation"><label className="settings-search-label" htmlFor="settings-search">Find a setting</label><input id="settings-search" type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search settings…" className="luna-input" />
            <nav aria-label="Settings categories" className="settings-category-list">{categories.map(item=><button type="button" key={item.id} data-category={item.id} aria-current={category===item.id?'page':undefined} onClick={()=>openCategory(item.id)}>{item.label}</button>)}</nav>
            <label className="settings-mobile-select">Category<select aria-label="Settings category" value={categories.some(c=>c.id===category)?category:''} onChange={e=>openCategory(e.target.value as SettingsCategory)}><option value="" disabled>Choose a category</option>{categories.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
            {!categories.length && <p role="status" className="settings-empty">No matching settings. Try “voice”, “keys” or “memory”.</p>}
          </aside>
          <div ref={contentRef} className="settings-content"><header className="settings-section-header"><h3>{currentCategory.label}</h3><p>{currentCategory.description}</p></header>
            {page('general', <>
          {/* User Identity Section */}
          <div className="p-3.5 rounded-xl bg-slate-900/60 border border-slate-800 space-y-3">
            <h4 className="text-xs font-hud text-pink-300 font-semibold flex items-center gap-1.5">
              <UserCheck className="w-4 h-4 text-pink-400" /> About you
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-subhud text-slate-400 block mb-1" htmlFor="profile-name">Your name</label>
                <input
                  type="text"
                  id="profile-name" value={profile.name}
                  onChange={(e) => onUpdateProfile({ name: e.target.value })}
                  placeholder="Aarav"
                  className="w-full bg-slate-950 border border-pink-500/30 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-pink-400"
                />
              </div>
              <div>
                <label className="text-[11px] font-subhud text-slate-400 block mb-1" htmlFor="profile-title">Preferred title</label>
                <input
                  type="text"
                  id="profile-title" value={profile.title}
                  onChange={(e) => onUpdateProfile({ title: e.target.value })}
                  placeholder="Aarav"
                  className="w-full bg-slate-950 border border-pink-500/30 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-pink-400"
                />
                <p className="text-[10px] text-pink-400/80 mt-1">Used by your existing conversation preferences.</p>
              </div>
            </div>
          </div>

          {/* Display & Device Controls */}
          <div className="p-3.5 rounded-xl bg-slate-900/60 border border-slate-800 space-y-3">
            <h4 className="text-xs font-hud text-cyan-300 font-semibold flex items-center gap-1.5">
              <Smartphone className="w-4 h-4 text-cyan-400" /> Display & device
            </h4>

            <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-950 border border-slate-800">
              <div>
                <p className="text-xs font-hud text-white font-medium">Screen Keep-Awake</p>
                <p className="text-[11px] text-slate-400">Keeps your screen awake during hands-free voice chats</p>
              </div>
              <button
                type="button"
                aria-label="Keep screen awake" aria-pressed={isWakeLockActive} onClick={onToggleWakeLock}
                className={`relative inline-flex h-5 w-10 items-center rounded-full transition-colors ${
                  isWakeLockActive ? 'bg-pink-500' : 'bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                    isWakeLockActive ? 'translate-x-5' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Opt-in proactive companion: local timer only, no background notifications or voice */}
          <div className="p-3.5 rounded-xl bg-slate-900/60 border border-pink-500/25 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h4 className="text-xs font-hud text-pink-300 font-semibold">Optional check-ins</h4>
                <p className="text-[10px] text-slate-400 mt-1">When enabled, LUNA can add a gentle chat prompt after you are idle.</p>
              </div>
              <button
                type="button"
                aria-pressed={Boolean(profile.proactiveCompanionEnabled)}
                aria-label="Optional companion check-ins"  onClick={() => onUpdateProfile({ proactiveCompanionEnabled: !profile.proactiveCompanionEnabled })}
                className={`relative inline-flex h-5 w-10 shrink-0 items-center rounded-full transition-colors ${profile.proactiveCompanionEnabled ? 'bg-pink-500' : 'bg-slate-700'}`}
              >
                <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${profile.proactiveCompanionEnabled ? 'translate-x-5' : 'translate-x-1'}`} />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-[10px] text-slate-400">
                Inactivity delay
                <select aria-label="Proactive conversation inactivity delay" value={profile.proactiveInactivityMinutes || 20} onChange={(event) => onUpdateProfile({ proactiveInactivityMinutes: Number(event.target.value) })} className="mt-1 w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-2 text-xs text-white">
                  {[10, 20, 30, 45, 60].map((minutes) => <option key={minutes} value={minutes}>{minutes} minutes</option>)}
                </select>
              </label>
              <label className="text-[10px] text-slate-400">
                Maximum prompts per day
                <select aria-label="Maximum proactive messages per day" value={profile.proactiveDailyLimit || 1} onChange={(event) => onUpdateProfile({ proactiveDailyLimit: Number(event.target.value) as 1 | 2 })} className="mt-1 w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-2 text-xs text-white">
                  <option value={1}>Once a day</option>
                  <option value={2}>Twice a day</option>
                </select>
              </label>
              <label className="text-[10px] text-slate-400">
                Quiet hours start
                <input aria-label="Quiet hours start" type="time" value={profile.proactiveQuietHoursStart || '22:00'} onChange={(event) => onUpdateProfile({ proactiveQuietHoursStart: event.target.value })} className="mt-1 w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-2 text-xs text-white" />
              </label>
              <label className="text-[10px] text-slate-400">
                Quiet hours end
                <input aria-label="Quiet hours end" type="time" value={profile.proactiveQuietHoursEnd || '08:00'} onChange={(event) => onUpdateProfile({ proactiveQuietHoursEnd: event.target.value })} className="mt-1 w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-2 text-xs text-white" />
              </label>
            </div>
            <p className="text-[10px] text-slate-500">Prompts are local chat messages only. LUNA must be open, visible and focused; there are no background notifications or microphone monitoring. Typing, active speech and open settings pause prompts.</p>
          </div>


            </>)}
            {page('voice', <><LunaVoicePanel profile={profile} onUpdateProfile={onUpdateProfile} onOpenProviderSetup={()=>openCategory('security')} /><section className="settings-block"><h4>Listening & conversation</h4>            {/* Auto-send voice messages */}
            <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-950 border border-slate-800">
              <div>
                <p className="text-xs font-hud text-white font-medium">Auto-Send Voice Messages</p>
                <p className="text-[11px] text-slate-400">Final speech submits automatically (hands-free). Off = edit before sending.</p>
              </div>
              <button
                type="button"
                aria-label="Auto-send voice messages" aria-pressed={Boolean(profile.autoSendVoice)} onClick={() => onUpdateProfile({ autoSendVoice: !profile.autoSendVoice })}
                className={`relative inline-flex h-5 w-10 items-center rounded-full transition-colors ${
                  profile.autoSendVoice ? 'bg-cyan-500' : 'bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                    profile.autoSendVoice ? 'translate-x-5' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {/* Auto-listen after speaking */}
            <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-950 border border-slate-800">
              <div>
                <p className="text-xs font-hud text-white font-medium">Auto-Listen After She Speaks</p>
                <p className="text-[11px] text-slate-400">Hands-free conversation mode — mic resumes automatically</p>
              </div>
              <button
                type="button"
                aria-label="Listen after LUNA finishes" aria-pressed={Boolean(profile.autoListenAfterSpeak)} onClick={() => onUpdateProfile({ autoListenAfterSpeak: !profile.autoListenAfterSpeak })}
                className={`relative inline-flex h-5 w-10 items-center rounded-full transition-colors ${
                  profile.autoListenAfterSpeak ? 'bg-cyan-500' : 'bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                    profile.autoListenAfterSpeak ? 'translate-x-5' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

<label className="settings-control-label">Conversation language<select aria-label="Conversation language" value={profile.languageMode} onChange={e=>onUpdateProfile({languageMode:e.target.value as UserProfile['languageMode']})}>{(['auto','hindi','hinglish','english'] as const).map(language=><option key={language} value={language}>{language}</option>)}</select></label><p>Microphone and speaker controls are independent. The speaker button in the app header controls automatic spoken replies.</p></section></>)}
            {page('ai', <><section className="settings-block"><h4>Gemini · conversation brain</h4><p>Gemini generates your replies. Gemini TTS is a separate voice choice under Voice & Speech. LUNA uses its existing automatic model selection; there is no manual model override here.</p><button className="luna-button" onClick={()=>openCategory('security')}>Manage API keys</button></section>          {/* Health Diagnostics */}
          <div className="p-3.5 rounded-xl bg-slate-900/60 border border-slate-800 space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-hud text-cyan-300 font-semibold flex items-center gap-1.5">
                <Shield className="w-4 h-4 text-cyan-400" /> Connection status
              </h4>
              <button
                type="button"
                onClick={checkBackendHealth}
                disabled={isCheckingHealth}
                className="text-xs text-pink-400 hover:text-pink-300 flex items-center gap-1 font-hud"
              >
                <RefreshCw className={`w-3 h-3 ${isCheckingHealth ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 text-[11px] font-subhud">
              <div className="p-2 rounded bg-slate-950 border border-slate-800">
                <span className="text-slate-400 block">Gemini Connection:</span>
                <span className={`font-code font-bold ${healthStatus?.geminiReachable ? 'text-emerald-400' : 'text-amber-300'}`}>
                  {healthStatus?.geminiReachable ? 'VERIFIED ONLINE' : healthStatus?.hasApiKey ? 'KEY SET · UNVERIFIED' : 'KEY MISSING'}
                </span>
              </div>
              <div className="p-2 rounded bg-slate-950 border border-slate-800">
                <span className="text-slate-400 block">Intelligence Engine:</span>
                <span className="text-emerald-400 font-code font-bold break-all">
                  {healthStatus?.model || 'unavailable'}
                </span>
              </div>

              <div className="p-2 rounded bg-slate-950 border border-slate-800">
                <span className="text-slate-400 block">Companion Status:</span>
                <span className={`font-code font-bold ${healthStatus?.status === 'online' ? 'text-emerald-400' : 'text-amber-300'}`}>
                  {healthStatus?.status === 'online' ? 'AI SERVICE VERIFIED' : healthStatus?.status === 'nokey' ? 'SETUP REQUIRED' : healthStatus?.status === 'offline' ? 'SERVER OFFLINE' : 'AI SERVICE UNVERIFIED'}
                </span>
              </div>
            </div>
          </div>
</>)}
            {page('personality', <><section className="settings-block"><h4>Modern Gen-Z Companion</h4><p>Warm, confident, playful and thoughtful when it matters. Your selected voice never changes LUNA’s personality or memories.</p><button className="luna-button" type="button" onClick={onOpenPersona}>Choose conversation persona</button></section>          <div className="p-3.5 rounded-xl bg-slate-900/60 border border-purple-500/25 space-y-3">
            <div>
              <h4 className="text-xs font-hud text-purple-200 font-semibold">Conversation style</h4>
              <p className="text-[10px] text-slate-400 mt-1">A light style preference. LUNA’s core personality and answer depth stay intact.</p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {([
                { id: 'natural', label: '🌙 Natural' },
                { id: 'playful', label: '✨ Playful' },
                { id: 'focus', label: '🎯 Focus' },
                { id: 'calm', label: '🫶 Calm' },
              ] as { id: ConversationStyle; label: string }[]).map((style) => (
                <button
                  key={style.id}
                  type="button"
                  onClick={() => onUpdateProfile({ conversationStyle: style.id })}
                  aria-pressed={(profile.conversationStyle || 'natural') === style.id}
                  className={`px-2 py-2 rounded-lg border text-[11px] transition-colors ${(profile.conversationStyle || 'natural') === style.id ? 'bg-purple-950/70 border-purple-400 text-purple-100' : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'}`}
                >
                  {style.label}
                </button>
              ))}
            </div>
          </div>

</>)}
            {page('memory', <section className="settings-block"><h4>Your memory, with your permission</h4><p>{memoryCount} saved {memoryCount===1?'memory':'memories'} · Memory is {memoryEnabled?'on':'off'}.</p><p>View, edit and remove saved memories in the Memory Vault. Important memories are saved only after your approval. Existing account sync, if configured, stays unchanged.</p><button className="luna-button" type="button" onClick={onOpenMemory}>Open Memory Vault</button><p>Opening this page does not save new memories or erase existing ones.</p></section>)}
            {page('security', <><ProviderCredentialsPanel compact showElevenLabsKeyManagement showVoiceTests={false} onSummary={onCredentialSummary} /><section className="settings-block"><h4>Permissions & account</h4><p>Microphone permission is requested when you start Talk. To repair a denied permission, use the app or operating system’s microphone settings. LUNA never enables the microphone here.</p><p>Desktop credentials use the existing encrypted local vault. Saved keys are masked. Voice and AI requests use only the provider you configure.</p>{onOpenAccount && <button className="luna-button" type="button" onClick={onOpenAccount}>Account & cloud sync</button>}</section></>)}
            {page('data', <section className="settings-block"><h4>Back up approved memories</h4><p>The Memory Vault supports JSON export and import. It does not export your API keys or make a full application backup.</p><button className="luna-button" type="button" onClick={onOpenMemory}>Open memory import & export</button><p>Existing chat and preferences remain stored by LUNA. No unsupported full-backup or reset button has been added.</p></section>)}
            {page('advanced', <>          <details><summary className="text-xs text-slate-400 cursor-pointer">Existing local playback diagnostics and device controls</summary>
          {/* Existing diagnostic controls, outside the three production voice choices. */}
          <div className="p-3.5 rounded-xl bg-slate-900/60 border border-pink-500/30 space-y-3 shadow-lg">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-hud text-pink-300 font-semibold flex items-center gap-1.5">
                <Volume2 className="w-4 h-4 text-pink-400" /> NATURAL HINDI VOICE ENGINE
              </h4>
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => { void audioService.prepareReferenceVoice().then(ready => { setIsReferenceReady(ready); if (ready) audioService.playReferenceVoice(); }); }}
                  disabled={false}
                  className="flex items-center gap-1 px-2.5 py-1 rounded bg-purple-900/80 border border-purple-400 text-purple-200 text-xs font-hud hover:bg-purple-800 transition-colors cursor-pointer"
                  title="Plays your ORIGINAL uploaded recording (reference only — LUNA's generated speech uses the voice engine above)"
                >
                  <Play className="w-3 h-3 fill-current text-amber-300" />
                  {isReferenceReady ? '🎵 Reference Clip (original)' : 'Reference clip unavailable'}
                </button>
                <button
                  type="button"
                  onClick={handleTestHindi}
                  disabled={isPlayingTest}
                  className="flex items-center gap-1 px-2.5 py-1 rounded bg-pink-950/80 border border-pink-400 text-pink-200 text-xs font-hud hover:bg-pink-900 transition-colors cursor-pointer"
                >
                  <Play className="w-3 h-3 fill-current" />
                  {isPlayingTest ? 'बोल रही हूँ...' : '🌸 Test Speech'}
                </button>
              </div>
            </div>
            {referenceClipError && <p role="status" className="text-[11px] text-slate-400">{referenceClipError}</p>}
            {voiceTestNotice && (
              <p role="status" className="text-[11px] text-amber-300" aria-live="polite">
                {voiceTestNotice}
              </p>
            )}

            <div className="rounded-lg border border-pink-500/30 bg-slate-950/70 p-3 space-y-2">
              <div className="rounded-lg border border-indigo-500/30 bg-indigo-950/20 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-subhud text-indigo-200">HINDI / HINGLISH LOCAL VOICE</p>
                    <p className="text-[10px] text-slate-400 mt-1">Select which local engine handles Hindi and Hinglish. English continues to use the installed Windows voice.</p>
                  </div>
                  <span role="status" className="text-[10px] text-slate-300">
                    Inaya: {!indusStatus ? 'checking runtime…' : indusStatus.state === 'ready' ? 'ready' : indusStatus.available ? 'ready to initialize' : 'runtime or model unavailable'}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2">
                  <p className="text-xs text-indigo-100">Inaya · approved local voice</p>

                  <div className="flex items-center justify-end gap-1.5 self-end">
                    <button type="button" onClick={handleInayaHindiPreview} disabled={isPlayingTest || !indusStatus?.available} className="px-3 py-2 rounded-lg border border-indigo-400/50 bg-indigo-950/40 text-[11px] text-indigo-100 disabled:opacity-40">
                      {isInayaPreview ? 'Local voice speaking…' : 'Test Inaya'}
                    </button>
                    {isInayaPreview && (
                      <button type="button" onClick={stopInayaPreview} className="px-3 py-2 rounded-lg border border-rose-400/50 bg-rose-950/40 text-[11px] text-rose-100">
                        Stop local voice
                      </button>
                    )}
                  </div>
                </div>
                <p className="text-[10px] text-slate-500">
                  Inaya runs locally from the existing isolated test model. State: {indusStatus?.state || 'not detected'}{indusStatus?.startupMs !== undefined ? ` · startup ${indusStatus.startupMs} ms` : ''}{indusStatus?.firstAudioMs !== null && indusStatus?.firstAudioMs !== undefined ? ` · first audio ${indusStatus.firstAudioMs} ms` : ''}{indusStatus?.lastGenerationMs !== null && indusStatus?.lastGenerationMs !== undefined ? ` · last synthesis ${indusStatus.lastGenerationMs} ms` : ''}{indusStatus?.errorCategory ? ` · ${indusStatus.errorCategory}` : ''}.
                </p>
                <p className="text-[10px] text-cyan-200/80" role="status" aria-live="polite">Last local speech playback: {indusPlaybackStatus}. Playback events do not prove that physical speaker output was heard.</p>
                <p className="text-[10px] text-amber-200/80">The active selection is stored with this development profile. Quality tests do not change it.</p>
                {canRunInayaQualityLab && (
                  <details className="rounded-md border border-indigo-400/20 bg-slate-950/50 p-2">
                    <summary className="cursor-pointer text-[10px] font-medium text-indigo-200">Inaya quality lab · development only</summary>
                    {BilingualListeningLab && <React.Suspense fallback={<p>Loading local listening samples…</p>}><BilingualListeningLab /></React.Suspense>}
                    <p className="mt-2 text-[10px] text-slate-400">These offline tests use the approved Inaya model and do not change the saved voice. The A/B controls compare source spelling, prepared speech and clause-level Windows English routing.</p>
                    <div className="mt-2 grid grid-cols-2 gap-1.5">
                      {inayaQualityTests.map((sample) => (
                        <button
                          key={sample.label}
                          type="button"
                          onClick={() => runInayaLocalSample(sample.text, sample.label)}
                          disabled={isPlayingTest || !indusStatus?.available}
                          className="rounded border border-indigo-400/30 px-2 py-1.5 text-left text-[10px] text-indigo-100 hover:bg-indigo-950/60 disabled:opacity-40"
                        >
                          {sample.label}
                        </button>
                      ))}
                    </div>
                    <div className="mt-3 rounded border border-cyan-500/30 bg-cyan-950/10 p-2 space-y-2">
                      <p className="text-[10px] font-medium text-cyan-100">Same-text voice consistency check</p>
                      <p className="text-[9px] text-slate-400">Listen to each result. The English text stays identical across Inaya and Windows; mixed tests compare one-voice delivery with complete Hindi and English clauses. These tests do not change the saved voice.</p>
                      <div className="flex flex-wrap gap-1.5">
                        <button type="button" onClick={() => runInayaLocalSample(inayaConsistencyEnglish, 'A · same English through Inaya', false, 'keep-hinglish', false, true)} disabled={isPlayingTest || !indusStatus?.available} className="rounded border border-cyan-400/30 px-2 py-1.5 text-[9px] text-cyan-100 disabled:opacity-40">A · English via Inaya</button>
                        <button type="button" onClick={() => handleLocalSpeechTest(inayaConsistencyEnglish, 'same English via Windows')} disabled={isPlayingTest} className="rounded border border-slate-400/30 px-2 py-1.5 text-[9px] text-slate-100 disabled:opacity-40">B · same English via Windows</button>
                        <button type="button" onClick={() => runInayaLocalSample(inayaConsistencyMixed, 'C · mixed sentence, one Inaya voice', true, 'keep-hinglish', false)} disabled={isPlayingTest || !indusStatus?.available} className="rounded border border-indigo-400/30 px-2 py-1.5 text-[9px] text-indigo-100 disabled:opacity-40">C · mixed, one voice</button>
                        <button type="button" onClick={() => runInayaLocalSample(inayaConsistencyClauses, 'D · complete Hindi and English clauses', true, 'split-by-script', false)} disabled={isPlayingTest || !indusStatus?.available} className="rounded border border-violet-400/30 px-2 py-1.5 text-[9px] text-violet-100 disabled:opacity-40">D · clause split</button>
                      </div>
                      <p className="text-[9px] text-slate-500">Inaya English forcing is limited to these development-only A/B controls. Normal LUNA language routing is unchanged.</p>
                    </div>
                    <div className="mt-3 rounded border border-amber-500/30 bg-amber-950/10 p-2 space-y-2">
                      <p className="text-[10px] font-medium text-amber-100">Pronunciation A/B · no correction is saved automatically</p>
                      <p className="text-[9px] text-slate-400">Original spelling and a Devanagari candidate are test inputs only. Listen for Aarav, hehehe, the complete word “interest,” and the surrounding sentence before deciding whether any speech-only correction is appropriate.</p>
                      <div className="flex flex-wrap gap-1.5">
                        <button type="button" onClick={() => runInayaLocalSample(inayaTargetOriginal, 'A · original English target words via Inaya', false, 'keep-hinglish', false, true)} disabled={isPlayingTest || !indusStatus?.available} className="rounded border border-amber-400/30 px-2 py-1.5 text-[9px] text-amber-100 disabled:opacity-40">A · original via Inaya</button>
                        <button type="button" onClick={() => runInayaLocalSample(inayaTargetCandidate, 'B · pronunciation candidate via Inaya', false, 'keep-hinglish', false, true)} disabled={isPlayingTest || !indusStatus?.available} className="rounded border border-yellow-400/30 px-2 py-1.5 text-[9px] text-yellow-100 disabled:opacity-40">B · candidate via Inaya</button>
                        <button type="button" onClick={() => handleLocalSpeechTest(inayaTargetOriginal, 'same English target words via Windows')} disabled={isPlayingTest} className="rounded border border-slate-400/30 px-2 py-1.5 text-[9px] text-slate-100 disabled:opacity-40">C · original via Windows</button>
                      </div>
                    </div>
                    {latestInayaCapture && (
                      <div className="mt-2 rounded border border-emerald-500/30 p-2 text-[9px] text-emerald-100">
                        Latest Inaya audio captured ({latestInayaCapture.label}). Save both files for listening and route/timing details:
                        {' '}<a className="underline" href={latestInayaCapture.wavUrl} download={`luna-${latestInayaCapture.label}.wav`}>Download WAV</a>
                        {' · '}<a className="underline" href={latestInayaCapture.metadataUrl} download={`luna-${latestInayaCapture.label}.json`}>Download metadata</a>
                      </div>
                    )}
                    <div className="mt-3 rounded border border-fuchsia-500/30 bg-fuchsia-950/10 p-2 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="flex items-start gap-2 text-[9px] text-fuchsia-100">
                          <input type="checkbox" checked={speechTraceEnabled} onChange={(event) => speechDiagnostics.setEnabled(event.target.checked)} className="mt-0.5" />
                          Capture request text and exact per-segment voice routes for this session.
                        </label>
                        <button type="button" onClick={() => speechDiagnostics.clear()} disabled={!speechTraces.length} className="rounded border border-fuchsia-400/30 px-2 py-1 text-[9px] text-fuchsia-100 disabled:opacity-40">Clear trace</button>
                      </div>
                      <p className="text-[9px] text-slate-400">Privacy: when enabled, original and speech-prepared response text stays in this app’s memory only, capped at the latest eight requests. It is not written to storage, console or network. It disappears when LUNA closes or you clear it. Turn this on only for a conversation you are comfortable inspecting.</p>
                      <div className="max-h-72 space-y-2 overflow-auto">
                        {speechTraces.slice().reverse().map((trace) => (
                          <details key={trace.id} className="rounded border border-slate-700 bg-slate-950/80 p-2 text-[9px] text-slate-300">
                            <summary className="cursor-pointer">{new Date(trace.createdAt).toLocaleTimeString()} · {trace.mode} · {trace.status} · {trace.segments.length} segment(s){trace.note ? ` · ${trace.note}` : ''}</summary>
                            <p className="mt-1"><strong>Original response:</strong> {trace.originalText || '—'}</p>
                            <p><strong>Speech-prepared:</strong> {trace.speechPreparedText || 'pending'}</p>
                            {trace.segments.map((segment) => (
                              <div key={`${trace.id}-${segment.index}`} className="mt-1 border-t border-slate-800 pt-1">
                                <p><strong>Segment {segment.index} · {segment.language} · {segment.engine} · {segment.status}</strong>{segment.voiceName ? ` · ${segment.voiceName} (${segment.voiceLanguage || 'locale unknown'})` : ''}</p>
                                <p>{segment.text}</p>
                                <p className="text-slate-500">{segment.reason}{segment.corrections.length ? ` · speech substitutions: ${segment.corrections.join(', ')}` : ' · no verified substitution'}{segment.sampleRate ? ` · ${segment.sampleRate} Hz` : ''}{segment.chunkCount !== undefined ? ` · ${segment.chunkCount} audio packet(s)` : ''}{segment.workerFirstAudioMs !== undefined ? ` · worker first audio ${segment.workerFirstAudioMs} ms` : ''}{segment.workerSynthesisMs !== undefined ? ` · worker synthesis ${segment.workerSynthesisMs} ms` : ''}{segment.maxInterChunkGapMs !== undefined ? ` · max packet gap ${segment.maxInterChunkGapMs} ms (${segment.interChunkGapCount || 0} ≥8 ms)` : ''}</p>
                                <p className="text-slate-500">Playback: start {segment.timings.playbackStartedMs ?? '—'} ms · end {segment.timings.playbackEndedMs ?? '—'} ms · between segments {segment.timings.interSegmentGapMs ?? '—'} ms</p>
                              </div>
                            ))}
                          </details>
                        ))}
                      </div>
                    </div>
                    <div className="mt-3 rounded border border-amber-700/40 bg-amber-950/10 p-2 space-y-2">
                      <p className="text-[10px] font-medium text-amber-200">Unapproved pronunciation A/B samples</p>
                      <div className="flex flex-wrap gap-1.5">
                        {PRONUNCIATION_AB_TEST_CASES.map((sample) => (
                          <button
                            key={sample.id}
                            type="button"
                            onClick={() => {
                              setInayaCompareOriginal(sample.originalText);
                              setInayaCompareCandidate(sample.candidateText);
                              setVoiceTestNotice(sample.label + ' loaded into the local A/B fields only. No correction was saved or applied to normal replies.');
                            }}
                            disabled={isPlayingTest}
                            className="rounded border border-amber-400/30 px-2 py-1 text-[9px] text-amber-100 disabled:opacity-40"
                          >
                            {sample.label}
                          </button>
                        ))}
                      </div>
                      <p className="text-[9px] text-slate-400">
                        A and B are forced through Inaya for a fair same-voice spelling comparison. Candidates stay test-only until you listen and choose one. C routes consecutive Latin-script runs to Windows speech and may switch voices inside a sentence; it is not grammatical clause detection.
                      </p>
                    </div>
                    <div className="mt-3 grid grid-cols-1 gap-2 lg:grid-cols-2">
                      <div className="rounded border border-slate-700/70 p-2 space-y-1.5">
                        <label className="block text-[10px] text-slate-300" htmlFor="inaya-compare-original">A · Original spelling (forced through Inaya for comparison)</label>
                        <textarea
                          id="inaya-compare-original"
                          value={inayaCompareOriginal}
                          onChange={(event) => setInayaCompareOriginal(event.target.value)}
                          rows={3}
                          className="w-full resize-y rounded border border-slate-700 bg-slate-900 p-2 text-[11px] text-white"
                          aria-label="Original Hindi or Hinglish sample"
                        />
                        <p className="text-[9px] text-slate-400">Test-only route; does not change normal voice routing:</p>
                        <pre className="max-h-24 overflow-auto whitespace-pre-wrap break-words rounded bg-slate-950 p-2 text-[9px] text-cyan-100">{inayaForcedPreview(inayaCompareOriginal) || 'No speech text'}</pre>
                        <button
                          type="button"
                          onClick={() => runInayaLocalSample(inayaCompareOriginal, 'A · original spelling through Inaya', false, 'keep-hinglish', false, true)}
                          disabled={isPlayingTest || !indusStatus?.available || !inayaCompareOriginal.trim()}
                          className="rounded border border-cyan-400/30 px-2 py-1.5 text-[10px] text-cyan-100 disabled:opacity-40"
                        >
                          Play A · original through Inaya
                        </button>
                        <p className="text-[9px] text-slate-500">C plays the original wording using script-run routing. Only its Inaya audio packets are captured; the complete mixed-engine playback is not exported as a WAV.</p>
                        <button
                          type="button"
                          onClick={() => runInayaLocalSample(inayaCompareOriginal, 'C · script-run routing alternative', false, 'split-by-script', false)}
                          disabled={isPlayingTest || !inayaCompareOriginal.trim()}
                          className="ml-1 rounded border border-violet-400/30 px-2 py-1.5 text-[10px] text-violet-100 disabled:opacity-40"
                        >
                          Play C · script-run route
                        </button>
                      </div>
                      <div className="rounded border border-amber-700/50 p-2 space-y-1.5">
                        <label className="block text-[10px] text-slate-300" htmlFor="inaya-compare-candidate">B · Candidate spelling (test only, forced through Inaya)</label>
                        <textarea
                          id="inaya-compare-candidate"
                          value={inayaCompareCandidate}
                          onChange={(event) => setInayaCompareCandidate(event.target.value)}
                          rows={3}
                          className="w-full resize-y rounded border border-slate-700 bg-slate-900 p-2 text-[11px] text-white"
                          aria-label="Experimental phonetic Hindi or Hinglish sample"
                        />
                        <p className="text-[9px] text-slate-400">Test-only route; does not change normal voice routing:</p>
                        <pre className="max-h-24 overflow-auto whitespace-pre-wrap break-words rounded bg-slate-950 p-2 text-[9px] text-amber-100">{inayaForcedPreview(inayaCompareCandidate) || 'No speech text'}</pre>
                        <button
                          type="button"
                          onClick={() => runInayaLocalSample(inayaCompareCandidate, 'B · candidate spelling through Inaya', false, 'keep-hinglish', false, true)}
                          disabled={isPlayingTest || !indusStatus?.available || !inayaCompareCandidate.trim()}
                          className="rounded border border-amber-400/30 px-2 py-1.5 text-[10px] text-amber-100 disabled:opacity-40"
                        >
                          Play B · candidate through Inaya
                        </button>
                      </div>
                      <div className="rounded border border-pink-700/50 p-2 space-y-1.5">
                        <label className="block text-[10px] text-slate-300" htmlFor="inaya-compare-expression">D · Expressive wording variant (test only)</label>
                        <textarea
                          id="inaya-compare-expression"
                          value={inayaCompareExpression}
                          onChange={(event) => setInayaCompareExpression(event.target.value)}
                          rows={3}
                          className="w-full resize-y rounded border border-slate-700 bg-slate-900 p-2 text-[11px] text-white"
                          aria-label="Expressive wording test sample"
                        />
                        <p className="text-[9px] text-slate-400">This compares the words and punctuation only. Inaya does not support native emotion tags, so this is not an emotion effect.</p>
                        <p className="text-[9px] text-slate-400">LUNA sends to Inaya:</p>
                        <pre className="max-h-24 overflow-auto whitespace-pre-wrap break-words rounded bg-slate-950 p-2 text-[9px] text-pink-100">{inayaPreparedPreview(inayaCompareExpression) || 'No speech text'}</pre>
                        <button
                          type="button"
                          onClick={() => runInayaLocalSample(inayaCompareExpression, 'D · expressive wording')}
                          disabled={isPlayingTest || !indusStatus?.available || !inayaCompareExpression.trim()}
                          className="rounded border border-pink-400/30 px-2 py-1.5 text-[10px] text-pink-100 disabled:opacity-40"
                        >
                          Play D · wording variant
                        </button>
                      </div>
                    </div>
                    <div className="mt-3 rounded border border-slate-700/70 bg-slate-950/60 p-2 text-[9px] text-slate-300">
                      <p className="font-medium text-indigo-200">Preparation trace</p>
                      <p className="mt-1"><strong>Original:</strong> {inayaSourceAnalysis.sourceText || '—'}</p>
                      <p><strong>Normalized:</strong> {inayaPreparedAnalysis.normalizedText || '—'}</p>
                      <p><strong>Detected language:</strong> {inayaPreparedAnalysis.detectedLanguage}</p>
                      <p className="mt-2"><strong>Token decisions:</strong></p>
                      <div className="flex flex-wrap gap-1">
                        {inayaPreparedAnalysis.tokenDecisions.slice(0, 80).map((token, index) => (
                          <span
                            key={token.sourceToken + '-' + index}
                            title={token.context + '\n' + token.reason
                              + (token.intendedReading ? '\nExpected reading: ' + token.intendedReading : '')
                              + (token.candidateSpeechRepresentation ? '\nTest-only candidate: ' + token.candidateSpeechRepresentation : '')}
                            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-[8px] text-slate-300"
                          >
                            {token.sourceToken}{token.speechToken !== token.sourceToken ? ' → ' + token.speechToken : ''} · {token.category} · {token.sourceLanguage} · {token.ttsMethod}
                            {token.verificationStatus === 'pending-owner-listening' ? ' · listen' : token.verificationStatus === 'existing-rule-audio-unverified' ? ' · audio unverified' : ''}
                          </span>
                        ))}
                        {inayaPreparedAnalysis.tokenDecisions.length > 80 && <span className="text-[8px] text-slate-500">+{inayaPreparedAnalysis.tokenDecisions.length - 80} tokens not shown</span>}
                      </div>
                      <p><strong>Current route:</strong> {inayaPreparedAnalysis.segments.map((item) => item.route).filter((route, index, all) => all.indexOf(route) === index).join(' + ') || 'none'}</p>
                      <p><strong>Applied correction:</strong> {inayaPreparedAnalysis.appliedCorrections.map((item) => `${item.source} → ${item.speechRepresentation}`).join('; ') || 'none'}</p>
                      {inayaPreparedAnalysis.segments.map((item, index) => (
                        <p key={`${item.language}-${index}`}><strong>{item.language.toUpperCase()} · {item.route}:</strong> {item.text} <span className="text-slate-500">({item.reason})</span></p>
                      ))}
                      <p className="mt-1 text-slate-500"><strong>Clause-split alternative:</strong> {inayaClauseAnalysis.segments.map((item) => `${item.route}: ${item.text}`).join(' | ') || 'none'}</p>
                    </div>
                    <div className="mt-3 rounded border border-amber-700/40 p-2 space-y-2">
                      <p className="text-[10px] font-medium text-amber-200">Save a correction after listening to A/B</p>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <input value={inayaCorrectionSource} onChange={(event) => setInayaCorrectionSource(event.target.value)} placeholder="English word or phrase" aria-label="Pronunciation correction source" className="rounded border border-slate-700 bg-slate-900 p-2 text-[10px] text-white" />
                        <input value={inayaCorrectionCandidate} onChange={(event) => setInayaCorrectionCandidate(event.target.value)} placeholder="Devanagari pronunciation" aria-label="Pronunciation correction candidate" className="rounded border border-slate-700 bg-slate-900 p-2 text-[10px] text-white" />
                      </div>
                      <label className="flex items-start gap-2 text-[9px] text-slate-400">
                        <input type="checkbox" checked={inayaCorrectionHeard} onChange={(event) => setInayaCorrectionHeard(event.target.checked)} className="mt-0.5" />
                        I listened to both actual Inaya versions and approve this pronunciation.
                      </label>
                      <button type="button" onClick={saveInayaLabCorrection} disabled={!inayaCorrectionHeard || !inayaCorrectionSource.trim() || !inayaCorrectionCandidate.trim()} className="rounded border border-amber-400/40 px-2 py-1.5 text-[10px] text-amber-100 disabled:opacity-40">Save verified correction to this development profile</button>
                      {inayaCorrectionNotice && <p role="status" aria-live="polite" className="text-[9px] text-cyan-200">{inayaCorrectionNotice}</p>}
                      <p className="text-[9px] text-slate-500">The correction is local to this development profile and changes speech text only. Do not save a candidate that you have not personally heard and preferred.</p>
                    </div>
                    <p className="mt-2 text-[10px] text-slate-400" role="status" aria-live="polite">
                      Last synthesis test: {indusLastSample} · {indusPlaybackStatus}
                      {indusStatus?.errorCategory ? ` · worker error: ${indusStatus.errorCategory}` : ''}
                    </p>
                    {inayaLabMetrics && (
                      <p className="mt-1 text-[9px] text-slate-500" role="status" aria-live="polite">
                        Lab timing · first audio chunk: {inayaLabMetrics.firstAudioChunkMs === null ? 'pending' : `${inayaLabMetrics.firstAudioChunkMs} ms`}
                        {' · '}first playback event: {inayaLabMetrics.firstPlaybackMs === null ? 'pending' : `${inayaLabMetrics.firstPlaybackMs} ms`}
                        {' · '}total: {inayaLabMetrics.totalPlaybackMs === null ? 'in progress' : `${inayaLabMetrics.totalPlaybackMs} ms`}
                        {' · '}segments: {inayaLabMetrics.segmentCount}
                      </p>
                    )}
                  </details>
                )}
              </div>
            </div>

            <div className="rounded-lg border border-emerald-500/25 bg-slate-950/70 p-3 space-y-2">
              <div>
                <p className="text-[11px] font-subhud text-emerald-200">OFFLINE SPEECH TESTS</p>
                <p className="text-[10px] text-slate-400 mt-1">These legacy device diagnostics test local speech only. The three voice choices above control normal replies.</p>
                <p className="text-[10px] text-slate-500 mt-1">
                  Hindi voice detected: {localHindiVoice ? `${localHindiVoice.name} (${localHindiVoice.lang})` : 'none detected'} · English voice detected: {localEnglishVoice ? `${localEnglishVoice.name} (${localEnglishVoice.lang})` : 'none detected'}
                </p>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <button type="button" onClick={() => handleLocalSpeechTest('नमस्ते! आज तुम्हारा दिन कैसा रहा? मैं सुन रही हूँ।', 'Hindi')} disabled={isPlayingTest || (!localHindiVoice && !kokoroStatus?.available)} className="px-2 py-1.5 rounded-lg border border-emerald-500/35 bg-emerald-950/30 text-[10px] text-emerald-100 disabled:opacity-40">Test offline Hindi</button>
                <button type="button" onClick={() => handleLocalSpeechTest('Hello! I am testing the installed local English voice. Please listen for clear, complete playback.', 'English')} disabled={isPlayingTest || !localEnglishVoice} className="px-2 py-1.5 rounded-lg border border-emerald-500/35 bg-emerald-950/30 text-[10px] text-emerald-100 disabled:opacity-40">Test local English</button>
                <button type="button" onClick={handleLongLocalSpeechTest} disabled={isPlayingTest || (!localHindiVoice && !kokoroStatus?.available) || !localEnglishVoice} className="px-2 py-1.5 rounded-lg border border-emerald-500/35 bg-emerald-950/30 text-[10px] text-emerald-100 disabled:opacity-40">Test 10 sentences</button>
                <button type="button" onClick={stopLocalSpeechTest} disabled={!isPlayingTest} className="px-2 py-1.5 rounded-lg border border-pink-500/40 bg-pink-950/30 text-[10px] text-pink-100 disabled:opacity-40">Stop local test</button>
              </div>
              <p className="text-[10px] text-slate-500">“Detected” means the browser exposed the voice. Playback events cannot verify physical speaker output; please confirm that you actually hear each test.</p>
            </div>

            {/* Existing presets remain for system/browser speech; Kokoro has a separate measured lab above. */}
            <div>
              <label className="text-[11px] font-subhud text-slate-400 block mb-1.5">
                Windows / Browser Voice Presets:
              </label>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => applyVoicePreset(1.10, 0.98)}
                  className={`px-2 py-1.5 rounded-lg border text-xs text-center transition-all ${
                    profile.speechPitch <= 1.15
                      ? 'bg-pink-950/70 border-pink-400 text-pink-200 shadow-[0_0_10px_rgba(244,114,182,0.3)]'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  Device preset · softer
                </button>
                <button
                  type="button"
                  onClick={() => applyVoicePreset(1.18, 1.02)}
                  className={`px-2 py-1.5 rounded-lg border text-xs text-center transition-all ${
                    profile.speechPitch > 1.15 && profile.speechPitch < 1.25
                      ? 'bg-purple-950/70 border-purple-400 text-purple-200'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  Device preset · brighter
                </button>
                <button
                  type="button"
                  onClick={() => applyVoicePreset(1.28, 1.02)}
                  className={`px-2 py-1.5 rounded-lg border text-xs text-center transition-all ${
                    profile.speechPitch >= 1.25
                      ? 'bg-cyan-950/70 border-cyan-400 text-cyan-200'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  Device preset · higher pitch
                </button>
              </div>
            </div>

            {/* Voice Dropdown */}
            <div>
              <label className="text-[11px] font-subhud text-slate-400 block mb-1">
                Select Browser Fallback Voice ({voices.length} detected)
              </label>
              <select
                value={profile.preferredVoiceURI}
                onChange={(e) => onUpdateProfile({ preferredVoiceURI: e.target.value })}
                className="w-full bg-slate-950 border border-pink-500/30 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-pink-400"
              >
                <option value="">Browser default (auto-detect Hindi/English)</option>
                {voices.map((v) => (
                  <option key={v.voiceURI} value={v.voiceURI}>
                    {v.name} ({v.lang}) {v.isHindi ? '🇮🇳 [Hindi]' : v.isIndianEnglish ? '🇮🇳 [Indian English]' : ''} {v.isFemale ? '👩 [Female]' : ''}
                  </option>
                ))}
              </select>
              <p className="text-[10px] text-slate-500 mt-1">
                This selection applies to browser speech. Gemini TTS uses the server-configured voice.
              </p>
            </div>

            {/* Speech Rate & system voice pitch sliders */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <div className="flex justify-between text-[11px] font-subhud text-slate-400 mb-1">
                  <span>Speed (Rate)</span>
                  <span className="text-cyan-300 font-code">{profile.speechRate}x</span>
                </div>
                <input
                  type="range"
                  min="0.8"
                  max="1.3"
                  step="0.02"
                  value={profile.speechRate}
                  onChange={(e) => onUpdateProfile({ speechRate: parseFloat(e.target.value) })}
                  className="w-full accent-cyan-400 cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between text-[11px] font-subhud text-slate-400 mb-1">
                  <span>Windows / Browser Voice Pitch</span>
                  <span className="text-pink-300 font-code">{profile.speechPitch}x</span>
                </div>
                <input
                  type="range"
                  min="0.9"
                  max="1.5"
                  step="0.02"
                  value={profile.speechPitch}
                  onChange={(e) => onUpdateProfile({ speechPitch: parseFloat(e.target.value) })}
                  className="w-full accent-pink-400 cursor-pointer"
                />
              </div>
            </div>
            <p className="text-[10px] text-slate-500">Windows/browser controls below are for device diagnostics only; they do not change V1, V2 or V3 speaker identity.</p>
          </div>

          </details>
          {/* Health Diagnostics */}
          <div className="p-3.5 rounded-xl bg-slate-900/60 border border-slate-800 space-y-3">
            <h4 className="text-xs font-hud text-cyan-300 font-semibold flex items-center gap-1.5">
              <Shield className="w-4 h-4 text-cyan-400" /> Response timing
            </h4>
            <p className="text-[10px] text-slate-500">Most recent chat response. Audio timing records when the browser reports playback start; it cannot confirm the physical speaker volume.</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px] font-subhud">
              {[
                ['Gemini first token', performanceMetrics.geminiFirstTokenMs],
                ['Gemini complete', performanceMetrics.geminiCompleteMs],
                ['First text', performanceMetrics.firstTextMs],
                ['Full text', performanceMetrics.completeTextMs],
                ['TTS audio ready', performanceMetrics.ttsAudioReadyMs],
                ['Audio start', performanceMetrics.firstAudibleMs],
                ['Total', performanceMetrics.totalMs],
              ].map(([label, value]) => (
                <div key={String(label)} className="p-2 rounded bg-slate-950 border border-slate-800">
                  <span className="text-slate-400 block">{label}</span>
                  <span className="text-cyan-200 font-code font-bold">
                    {typeof value === 'number' ? `${value} ms` : 'Not recorded'}
                  </span>
                </div>
              ))}
            </div>
            <h4 className="pt-3 text-[11px] font-hud text-pink-200">VOICE TURN TIMELINE · ELAPSED FROM T0</h4>
            <p className="text-[10px] text-slate-500">
              Request {voiceTimeline.requestId ? voiceTimeline.requestId.slice(0, 8) : 'not recorded'}
              {voiceTimeline.inputMode ? ` · ${voiceTimeline.inputMode === 'direct-audio' ? 'direct audio' : 'browser transcript'}` : ''}
              . T0 is a local activity estimate. T8 is the browser playback event, not proof of speaker output.
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[10px] font-subhud">
              {([
                ['T0 Last speech activity', voiceTimeline.t0Detected ? 0 : null],
                ['T1 End-of-turn', voiceTimeline.t1EndOfTurnMs],
                [voiceTimeline.inputMode === 'direct-audio' ? 'T2 Recording ready' : 'T2 Transcript ready', voiceTimeline.t2InputReadyMs],
                ['T3 Request submitted', voiceTimeline.t3RequestSubmittedMs],
                ['T4 First Gemini token', voiceTimeline.t4FirstTokenMs],
                ['T5 First complete sentence', voiceTimeline.t5FirstSentenceMs],
                ['T6 First TTS request', voiceTimeline.t6TtsRequestMs],
                ['T7 First audio ready', voiceTimeline.t7FirstAudioReadyMs],
                ['T8 Playback event', voiceTimeline.t8PlaybackStartedMs],
                ['T9 Playback completed', voiceTimeline.t9PlaybackCompletedMs],
              ] as const).map(([label, value]) => (
                <div key={label} className="p-2 rounded bg-slate-950 border border-slate-800">
                  <span className="text-slate-400 block">{label}</span>
                  <span className="text-pink-200 font-code font-bold">
                    {typeof value === 'number' ? `${value} ms from T0` : 'Not recorded'}
                  </span>
                </div>
              ))}
            </div>
            {voiceTimeline.inputMode === 'direct-audio' && <p className="text-[10px] text-amber-200/80">Current Windows Talk mode sends one audio recording directly to Gemini; it does not create a separate transcript. T2 is the ready recording.</p>}
            <h4 className="pt-3 text-[11px] font-hud text-purple-200">VOICE INPUT TO PLAYBACK · measured from microphone start</h4>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px] font-subhud">
              {[
                ['Mic startup', performanceMetrics.microphoneStartupMs],
                ['Last speech activity', performanceMetrics.lastSpeechActivityMs],
                ['Speech end detected', performanceMetrics.speechEndDetectedMs],
                ['Silence threshold', performanceMetrics.endpointSilenceMs],
                ['Transcript ready', performanceMetrics.transcriptReadyMs],
                ['Recognizer finalization', performanceMetrics.recognitionFinalizeMs],
                ['Recorded audio ready', performanceMetrics.recordingReadyMs],
                ['Recorder finalization', performanceMetrics.recordingFinalizeMs],
                ['Request submitted', performanceMetrics.requestSubmittedFromMicMs],
                ['First text', performanceMetrics.firstTextFromMicMs],
                ['First sentence', performanceMetrics.firstSentenceFromMicMs],
                ['First TTS request', performanceMetrics.ttsRequestFromMicMs],
                ['First audio ready', performanceMetrics.audioReadyFromMicMs],
                ['Playback started', performanceMetrics.playbackStartFromMicMs],
                ['Playback completed', performanceMetrics.completeFromMicMs],
              ].map(([label, value]) => (
                <div key={String(label)} className="p-2 rounded bg-slate-950 border border-slate-800">
                  <span className="text-slate-400 block">{label}</span>
                  <span className="text-purple-200 font-code font-bold">
                    {typeof value === 'number' ? `${value} ms` : 'Not recorded'}
                  </span>
                </div>
              ))}
            </div>
            <p className="text-[10px] text-slate-500">Windows Talk mode sends the recorded audio in the same Gemini chat request, so it does not have a separate transcript-ready time. Browser speech recognition records that stage when the provider finalizes the text.</p>
            <h4 className="pt-3 text-[11px] font-hud text-cyan-200">TTS SEGMENT TIMING · TEXT-FREE</h4>
            <p className="text-[10px] text-slate-500">Shows each audio segment’s preparation and playback timing. The segment text is never included here. Gap is the time between one segment ending and the next starting.</p>
            {speechSegmentTimings.length ? (
              <div className="space-y-2">
                {speechSegmentTimings.map((timing) => (
                  <div key={timing.segment} className="rounded-lg border border-slate-800 bg-slate-950/80 p-2.5">
                    <div className="mb-1 flex items-center justify-between text-[10px] font-hud">
                      <span className="text-cyan-200">SEGMENT {timing.segment}</span>
                      <span className="text-slate-400">{timing.provider || 'provider pending'}</span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[9px] font-code text-slate-400">
                      {([
                        ['Text ready', timing.textReadyMs],
                        ['Request started', timing.requestStartedMs],
                        ['Audio ready', timing.audioReadyMs],
                        ['Decoded', timing.decodeReadyMs],
                        ['Playback started', timing.playbackStartedMs],
                        ['Playback ended', timing.playbackEndedMs],
                        ['Inter-segment gap', timing.interSegmentGapMs],
                      ] as const).map(([label, value]) => (
                        <span key={label}>{label}: <b className="text-slate-200">{typeof value === 'number' ? `${value} ms` : '—'}</b></span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : <p className="text-[10px] text-slate-500">No TTS segments measured in this session.</p>}
          </div>

</>)}
            {page('about', <><section className="settings-block"><h4>LUNA 2.0</h4><p>Your personal AI companion · source development application.</p>            <div className="grid grid-cols-2 gap-2 text-[11px] font-subhud">
              <div className="p-2 rounded bg-slate-950 border border-slate-800">
                <span className="text-slate-400 block">Release</span>
                <span className="text-white font-code font-bold">{buildInfo.productName} {buildInfo.version}</span>
              </div>
              <div className="p-2 rounded bg-slate-950 border border-slate-800">
                <span className="text-slate-400 block">Build</span>
                <span className="text-white font-code font-bold">{buildInfo.buildId} · {buildInfo.buildDate}</span>
              </div>
            </div>
<p>React · Vite · Express · Electron. Existing local voice attribution: LUNA_LOCAL_HINDI_VOICE_ATTRIBUTION.md in the project. No new voices or models were added by this UI update.</p></section>          <section className="p-3 rounded-xl bg-cyan-950/30 border border-cyan-500/25 space-y-1.5" aria-labelledby="install-help-title">
            <h4 id="install-help-title" className="text-xs font-hud text-cyan-200 font-semibold">INSTALL LUNA ON THIS DEVICE</h4>
            <p className="text-[11px] text-slate-300 font-subhud">
              Android and supported desktop browsers: use the <strong>Install</strong> button in the top bar when it appears, or choose Install from the browser menu.
            </p>
            <p className="text-[11px] text-slate-300 font-subhud">
              iPhone and iPad: in Safari, open Share and choose <strong>Add to Home Screen</strong>.
            </p>
            <p className="text-[10px] text-slate-500 font-subhud">LUNA's app shell can open offline after an online visit; Gemini AI still needs a connection.</p>
          </section>

</>)}
          </div>
        </div>
        <footer className="settings-footer"><p>Preferences save automatically. Provider keys and Voice ID use their own save controls.</p><button className="luna-button luna-button-primary" type="button" onClick={onClose}>Done</button></footer>
      </div>
    </div>
  );
};
