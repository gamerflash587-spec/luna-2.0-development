import React, { useState, useEffect, useRef, useCallback } from 'react';
import { TopStatusBar } from './components/TopStatusBar';
import { ChatHUD } from './components/ChatHUD';
import { CommandBar } from './components/CommandBar';
import { TalkView } from './components/TalkView';
import { PersonaSelectorModal, PERSONA_CONFIGS } from './components/PersonaSelectorModal';
import { MemoryVaultModal } from './components/MemoryVaultModal';
import { SettingsModal } from './components/SettingsModal';
import { SetupWizard } from './components/SetupWizard';
import { AccountModal } from './components/AccountModal';
import { Message, PersonaId, UserProfile, MemoryItem, MemoryCategory } from './types';
import { audioService } from './services/audioService';
import { selectedLunaVoice, selectedVoiceOptions } from './utils/voiceSelection';
import { speechService, type SpeechSegmentTiming } from './services/speechService';
import { memoryService } from './services/memoryService';
import { chatService, ChatServiceError } from './services/chatService';
import { useConnectionStatus } from './hooks/useConnectionStatus';
import { useCloudAccount } from './hooks/useCloudAccount';
import { cloudSignUpEnabled } from './services/supabaseClient';
import { resolveAppMode, type AppMode } from './utils/appMode';
import { isWithinQuietHours } from './utils/proactive';
import {
  createVoiceTimelineClock,
  getVoiceTimelineReadout,
  type VoiceTimelineClock,
  type VoiceTimelineEvent,
} from './utils/voiceTiming';
import { APP_BUILD_INFO } from './buildInfo';

type ResponsePerformanceMetrics = {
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

const EMPTY_RESPONSE_PERFORMANCE: ResponsePerformanceMetrics = {
  microphoneStartupMs: null,
  lastSpeechActivityMs: null,
  speechEndDetectedMs: null,
  endpointSilenceMs: null,
  transcriptReadyMs: null,
  recognitionFinalizeMs: null,
  recordingReadyMs: null,
  recordingFinalizeMs: null,
  requestSubmittedFromMicMs: null,
  firstTextFromMicMs: null,
  firstSentenceFromMicMs: null,
  ttsRequestFromMicMs: null,
  audioReadyFromMicMs: null,
  playbackStartFromMicMs: null,
  completeFromMicMs: null,
  geminiFirstTokenMs: null,
  geminiCompleteMs: null,
  firstTextMs: null,
  completeTextMs: null,
  ttsAudioReadyMs: null,
  firstAudibleMs: null,
  totalMs: null,
};

const DEFAULT_PROFILE: UserProfile = {
  name: 'Friend',
  title: 'Friend',
  languageMode: 'hindi',
  autoSpeak: true,
  speechRate: 0.98,
  speechPitch: 1.10,
  preferredVoiceURI: '',
  localHindiVoice: 'hf_beta',
  localHindiEngine: 'indus-inaya',
  isMemoryEnabled: true,
  keepScreenAwake: true,
  voiceEngine: 'auto',
  fallbackVoiceEngine: 'gemini',
  conversationStyle: 'natural',
  autoListenAfterSpeak: false,
  autoSendVoice: true,
  enableSearch: false,
  proactiveCompanionEnabled: false,
  proactiveInactivityMinutes: 20,
  proactiveQuietHoursStart: '22:00',
  proactiveQuietHoursEnd: '08:00',
  proactiveDailyLimit: 1,
};

const DEFAULT_GREETING =
  "अरे हेलो! 😄 मैं LUNA हूँ, तुम्हारी अपनी AI companion! बताओ, आज क्या चल रहा है—कोई सवाल पूछना है, पढ़ाई या कोडिंग में help चाहिए, या बस यूं ही गपशप करनी है?";

function voiceFailureNotice(info: { failedChunks: number; message?: string }): string {
  if (info.message) return `⚠️ ${info.message}`;
  const segments = info.failedChunks === 1 ? 'audio segment' : 'audio segments';
  return `⚠️ ${info.failedChunks} voice ${segments} could not be played; the spoken response may be incomplete.`;
}

export default function App() {
  const connection = useConnectionStatus();

  const [profile, setProfile] = useState<UserProfile>(() => {
    try {
      const saved = localStorage.getItem('luna_user_profile_v2');
      if (saved) {
        const parsed = JSON.parse(saved);
        return { ...DEFAULT_PROFILE, ...parsed, languageMode: parsed.languageMode || 'hindi' };
      }
      return DEFAULT_PROFILE;
    } catch {
      return DEFAULT_PROFILE;
    }
  });

  const [mode, setMode] = useState<AppMode>(() => {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem('luna_mode_v1');
    } catch {
      // The Talk shortcut URL remains usable if browser storage is unavailable.
    }
    return resolveAppMode(window.location.search, saved);
  });

  const [currentPersona, setCurrentPersona] = useState<PersonaId>(() => {
    return (localStorage.getItem('luna_persona_v2') as PersonaId) || 'balanced';
  });

  const [messages, setMessages] = useState<Message[]>(() => {
    try {
      const saved = localStorage.getItem('luna_chat_history_v2');
      if (saved) {
        const parsed: Message[] = JSON.parse(saved);
        if (parsed.length > 0) return parsed;
      }
    } catch {}
    return [
      {
        id: 'msg-init',
        role: 'model',
        content: DEFAULT_GREETING,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
    ];
  });

  const [memories, setMemories] = useState<MemoryItem[]>(() => memoryService.getMemories());
  const [isMemoryEnabled, setIsMemoryEnabled] = useState<boolean>(() => memoryService.isMemoryEnabled());
  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);
  const [setupState, setSetupState] = useState<{ loading: boolean; required: boolean; error?: string }>({ loading: true, required: true });

  useEffect(() => {
    let cancelled = false;
    const checkSetup = async () => {
      try {
        if (window.lunaDesktop?.isDesktop) {
          const summary = await window.lunaDesktop.credentials.getSummary();
          if (!cancelled) setSetupState({ loading: false, required: !summary.hasGeminiKey || !summary.setupComplete });
          return;
        }
        const response = await fetch('/api/setup-status', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
        if (!response.ok) throw new Error('LUNA could not check its provider configuration.');
        const status = await response.json();
        let finished = false;
        try { finished = localStorage.getItem('luna_setup_complete_v1') === 'true'; } catch {}
        if (!cancelled) setSetupState({ loading: false, required: !status.hasGeminiKey || !finished });
      } catch (error) {
        if (!cancelled) setSetupState({ loading: false, required: true, error: error instanceof Error ? error.message : 'LUNA setup could not be checked.' });
      }
    };
    void checkSetup();
    return () => { cancelled = true; };
  }, []);

  const applyCloudState = useCallback((state: {
    profile: UserProfile;
    persona: PersonaId;
    messages: Message[];
    memories: MemoryItem[];
    memoryEnabled: boolean;
  }) => {
    setProfile({ ...DEFAULT_PROFILE, ...state.profile });
    setCurrentPersona(state.persona);
    setMessages(state.messages);
    memoryService.saveMemories(state.memories);
    setMemories(state.memories);
    memoryService.setMemoryEnabled(state.memoryEnabled);
    setIsMemoryEnabled(state.memoryEnabled);
  }, []);

  const resetCloudState = useCallback(() => {
    setProfile({ ...DEFAULT_PROFILE });
    setCurrentPersona('balanced');
    setMessages([{
      id: 'msg-init',
      role: 'model',
      content: DEFAULT_GREETING,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    }]);
    memoryService.clearAllMemories();
    setMemories([]);
    memoryService.setMemoryEnabled(true);
    setIsMemoryEnabled(true);
  }, []);

  const cloudAccount = useCloudAccount({
    localState: { profile, persona: currentPersona, messages, memories, memoryEnabled: isMemoryEnabled },
    applyState: applyCloudState,
    resetState: resetCloudState,
  });

  useEffect(() => {
    if (cloudAccount.configured) audioService.clearReferenceVoice();
  }, [cloudAccount.configured, cloudAccount.session?.user.id]);

  // Audio & UI States
  const [isListening, setIsListening] = useState<boolean>(false);
  const [isTranscribingVoice, setIsTranscribingVoice] = useState<boolean>(false);
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [isInterrupted, setIsInterrupted] = useState<boolean>(false);
  const [interimTranscript, setInterimTranscript] = useState<string>('');
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [micError, setMicError] = useState<string>('');
  const [voiceEngineNotice, setVoiceEngineNotice] = useState<string>('');
  const [responsePerformance, setResponsePerformance] = useState<ResponsePerformanceMetrics>(EMPTY_RESPONSE_PERFORMANCE);
  const [voiceTimeline, setVoiceTimeline] = useState(() => getVoiceTimelineReadout(null));
  const [speechSegmentTimings, setSpeechSegmentTimings] = useState<SpeechSegmentTiming[]>([]);

  // Composer state — shared pipeline for typed AND voice text
  const [inputText, setInputText] = useState<string>('');
  const [pendingAudioMessage, setPendingAudioMessage] = useState<Blob | null>(null);

  // Memory Suggestion Banner
  const [memorySuggestion, setMemorySuggestion] = useState<{ content: string; category: MemoryCategory } | null>(null);

  // Modals
  const [isPersonaModalOpen, setIsPersonaModalOpen] = useState<boolean>(false);
  const [isMemoryModalOpen, setIsMemoryModalOpen] = useState<boolean>(false);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState<boolean>(false);

  // Wake Lock
  const [isWakeLockActive, setIsWakeLockActive] = useState<boolean>(false);
  const wakeLockSentinelRef = useRef<any>(null);

  // Live refs for callbacks that must always see fresh state
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const isProcessingRef = useRef(isProcessing);
  isProcessingRef.current = isProcessing;
  const isStartingListeningRef = useRef(false);
  const isTranscribingVoiceRef = useRef(false);
  const voiceTurnStartedAtRef = useRef<number | null>(null);
  const voiceTurnPendingRef = useRef(false);
  const voiceCaptureMetricsRef = useRef<Partial<ResponsePerformanceMetrics>>({});
  const voiceTimelineRef = useRef<VoiceTimelineClock | null>(null);
  const interruptionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastUserActivityAtRef = useRef(Date.now());
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const publishVoiceTimeline = useCallback((clock: VoiceTimelineClock) => {
    if (voiceTimelineRef.current?.requestId !== clock.requestId) return;
    setVoiceTimeline(getVoiceTimelineReadout(clock));
  }, []);

  const markVoiceTimelineStage = useCallback((clock: VoiceTimelineClock | null, stage: VoiceTimelineEvent, at = performance.now()) => {
    if (!clock) return;
    clock[stage] = at;
    publishVoiceTimeline(clock);
  }, [publishVoiceTimeline]);

  // Local storage synchronization
  useEffect(() => {
    localStorage.setItem('luna_user_profile_v2', JSON.stringify(profile));
  }, [profile]);

  useEffect(() => {
    if (!profile.proactiveCompanionEnabled) return;

    const recordActivity = () => { lastUserActivityAtRef.current = Date.now(); };
    window.addEventListener('pointerdown', recordActivity, { passive: true });
    window.addEventListener('keydown', recordActivity);
    window.addEventListener('touchstart', recordActivity, { passive: true });
    window.addEventListener('focus', recordActivity);
    document.addEventListener('visibilitychange', recordActivity);

    const interval = window.setInterval(() => {
      if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
      if (
        isProcessing || isListening || isTranscribingVoice || isSpeaking || inputText.trim()
        || isSettingsModalOpen || isPersonaModalOpen || isMemoryModalOpen || isAccountModalOpen
      ) return;

      const activeElement = document.activeElement as HTMLElement | null;
      if (activeElement?.matches('input, textarea, select, [contenteditable="true"]')) return;

      const now = new Date();
      if (isWithinQuietHours(
        now,
        profile.proactiveQuietHoursStart || '22:00',
        profile.proactiveQuietHoursEnd || '08:00',
      )) return;

      const idleMinutes = Math.max(5, Math.min(120, Number(profile.proactiveInactivityMinutes) || 20));
      if (Date.now() - lastUserActivityAtRef.current < idleMinutes * 60_000) return;

      const usageKey = 'luna_proactive_daily_usage_v1';
      const dayKey = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
      let count = 0;
      try {
        const usage = JSON.parse(localStorage.getItem(usageKey) || '{}');
        count = usage.day === dayKey && Number.isInteger(usage.count) ? usage.count : 0;
        const dailyLimit = profile.proactiveDailyLimit === 2 ? 2 : 1;
        if (count >= dailyLimit) return;
        localStorage.setItem(usageKey, JSON.stringify({ day: dayKey, count: count + 1 }));
      } catch {
        return;
      }

      lastUserActivityAtRef.current = Date.now();
      const proactivePrompts = [
        'Hey, want to pick up where we left off, talk about something fun, or just vibe for a minute? No pressure ✨',
        'Got a little chat energy? We can revisit a project, swap a quick story, or keep it chill 💫',
      ];
      const prompt = proactivePrompts[count % proactivePrompts.length];
      setMessages((previous) => [...previous, {
        id: `msg-proactive-${Date.now()}`,
        role: 'model',
        content: prompt,
        timestamp: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        isProactive: true,
      }]);
    }, 15_000);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('pointerdown', recordActivity);
      window.removeEventListener('keydown', recordActivity);
      window.removeEventListener('touchstart', recordActivity);
      window.removeEventListener('focus', recordActivity);
      document.removeEventListener('visibilitychange', recordActivity);
    };
  }, [
    profile.proactiveCompanionEnabled,
    profile.proactiveInactivityMinutes,
    profile.proactiveQuietHoursStart,
    profile.proactiveQuietHoursEnd,
    profile.proactiveDailyLimit,
    isProcessing,
    isListening,
    isTranscribingVoice,
    isSpeaking,
    inputText,
    isSettingsModalOpen,
    isPersonaModalOpen,
    isMemoryModalOpen,
    isAccountModalOpen,
  ]);

  useEffect(() => {
    localStorage.setItem('luna_persona_v2', currentPersona);
  }, [currentPersona]);

  useEffect(() => {
    localStorage.setItem('luna_chat_history_v2', JSON.stringify(messages));
  }, [messages]);

  useEffect(() => {
    localStorage.setItem('luna_mode_v1', mode);
  }, [mode]);

  useEffect(() => {
    document.documentElement.lang = profile.languageMode === 'english'
      ? 'en'
      : profile.languageMode === 'hinglish'
        ? 'hi-Latn'
        : 'hi';
  }, [profile.languageMode]);

  // Screen Wake Lock
  const requestWakeLock = useCallback(async () => {
    if ('wakeLock' in navigator) {
      try {
        const lock = await (navigator as any).wakeLock.request('screen');
        wakeLockSentinelRef.current = lock;
        setIsWakeLockActive(true);
        lock.addEventListener('release', () => {
          setIsWakeLockActive(false);
          wakeLockSentinelRef.current = null;
        });
      } catch {
        setIsWakeLockActive(false);
      }
    }
  }, []);

  const releaseWakeLock = useCallback(() => {
    if (wakeLockSentinelRef.current) {
      wakeLockSentinelRef.current.release().catch(() => {});
      wakeLockSentinelRef.current = null;
      setIsWakeLockActive(false);
    }
  }, []);

  useEffect(() => {
    if (profile.keepScreenAwake) {
      requestWakeLock();
    } else {
      releaseWakeLock();
    }
    return () => {
      releaseWakeLock();
    };
  }, [profile.keepScreenAwake, requestWakeLock, releaseWakeLock]);

  useEffect(() => () => {
    if (interruptionTimerRef.current) clearTimeout(interruptionTimerRef.current);
  }, []);

  const markInterrupted = useCallback(() => {
    setIsInterrupted(true);
    if (interruptionTimerRef.current) clearTimeout(interruptionTimerRef.current);
    interruptionTimerRef.current = setTimeout(() => {
      interruptionTimerRef.current = null;
      setIsInterrupted(false);
    }, 1600);
  }, []);

  // TTS Speech Output — routed through speechService (Gemini TTS → WebSpeech fallback)
  const speakText = useCallback(
    (text: string, manual = false) => {
      // Automatic replies obey the speaker switch; an explicit Read Aloud
      // action remains available while automatic output is muted.
      if (!manual && !profile.autoSpeak) return;
      setIsSpeaking(true);
      setVoiceEngineNotice('');
      speechService.speak(text, {
        ...selectedVoiceOptions(profile),
        onEnd: () => setIsSpeaking(false),
        onError: (info) => setVoiceEngineNotice(voiceFailureNotice(info)),
        onEngineUsed: (engine, reason) => {
          if (engine === 'webspeech') {
            const isRouteNotice = reason?.startsWith('Speech route:');
            const isVoiceRecovery = reason?.startsWith('Voice recovery:');
            setVoiceEngineNotice(isRouteNotice
              ? `ℹ️ ${reason}`
              : isVoiceRecovery
                ? `⚠️ ${reason}`
                : `⚠️ ${reason || 'Gemini voice is unavailable'} — using the selected browser voice.`);
          } else if (reason) {
            setVoiceEngineNotice(`ℹ️ ${reason}`);
          }
        },
      });
    },
    [profile.lunaVoice, profile.voiceEmotion, profile.cloudVoiceConsent, profile.autoSpeak, profile.voiceEngine, profile.fallbackVoiceEngine, profile.preferredVoiceURI, profile.localHindiVoice, profile.localHindiEngine, profile.speechRate, profile.speechPitch]
  );

  const stopSpeaking = useCallback((interrupted = true) => {
    const wasSpeaking = speechService.isSpeaking();
    speechService.stop();
    if (interrupted && wasSpeaking && isProcessingRef.current) chatService.abortActiveRequest();
    setIsSpeaking(false);
    if (interrupted && wasSpeaking) markInterrupted();
  }, [markInterrupted]);

  const toggleAutomaticSpeech = useCallback(() => {
    const enabling = !profileRef.current.autoSpeak;
    if (!enabling) stopSpeaking(false);
    setProfile((current) => ({ ...current, autoSpeak: !current.autoSpeak }));
  }, [stopSpeaking]);

  // --- MICROPHONE: final transcript auto-sends (configurable), never interim ---
  const startListeningInternal = useCallback(async () => {
    if (isStartingListeningRef.current) return;
    isStartingListeningRef.current = true;
    voiceTurnStartedAtRef.current = performance.now();
    const voiceClock = createVoiceTimelineClock();
    voiceTimelineRef.current = voiceClock;
    setVoiceTimeline(getVoiceTimelineReadout(voiceClock));
    voiceTurnPendingRef.current = true;
    voiceCaptureMetricsRef.current = {};
    stopSpeaking(true);
    setMicError('');
    setVoiceEngineNotice('');

    const selectedLanguage = profileRef.current.languageMode;
    const languageMode = selectedLanguage === 'hindi' || selectedLanguage === 'english'
      ? selectedLanguage
      : 'hinglish';
    const lang = languageMode === 'english' ? 'en-IN' : 'hi-IN';
    setStatusMessage('Starting microphone…');

    try {
      await audioService.startListening({
        lang,
        languageMode,
        onInterim: (text) => setInterimTranscript(text),
        onTiming: (timing) => {
          voiceCaptureMetricsRef.current = { ...voiceCaptureMetricsRef.current, ...timing };
          if (timing.lastSpeechActivityAt !== undefined) voiceClock.lastSpeechActivityAt = timing.lastSpeechActivityAt;
          if (timing.speechEndDetectedAt !== undefined) {
            markVoiceTimelineStage(voiceClock, 'speechEndDetectedAt', timing.speechEndDetectedAt);
          }
          if (timing.transcriptReadyAt !== undefined) {
            voiceClock.inputMode = 'browser-transcript';
            markVoiceTimelineStage(voiceClock, 'inputReadyAt', timing.transcriptReadyAt);
          }
          if (timing.recordingReadyAt !== undefined) {
            voiceClock.inputMode = 'direct-audio';
            markVoiceTimelineStage(voiceClock, 'inputReadyAt', timing.recordingReadyAt);
          }
        },
        onFinal: (finalText) => {
          // Only FINAL results are used — never partial/interim transcripts
          isTranscribingVoiceRef.current = false;
          setIsTranscribingVoice(false);
          setInterimTranscript('');
          setIsListening(false);
          setStatusMessage('');
          const clean = finalText.trim();
          voiceClock.inputMode = 'browser-transcript';
          const inputReadyAt = voiceClock.inputReadyAt ?? performance.now();
          if (voiceClock.speechEndDetectedAt === null) markVoiceTimelineStage(voiceClock, 'speechEndDetectedAt', inputReadyAt);
          if (voiceClock.inputReadyAt === null) markVoiceTimelineStage(voiceClock, 'inputReadyAt', inputReadyAt);
          else publishVoiceTimeline(voiceClock);
          if (!clean) {
            voiceTurnPendingRef.current = false;
            voiceTurnStartedAtRef.current = null;
            return;
          }

          if (profileRef.current.autoSendVoice) {
            // Hands-free: submit exactly once, with the same duplicate guard as typing
            handleSendMessageRef.current(clean);
          } else {
            // Edit-before-send mode: land the text in the composer / Talk pending box
            setInputText((prev) => (prev.trim() ? `${prev.trim()} ${clean}` : clean));
          }
        },
        onAudioFinal: (recording) => {
          setIsTranscribingVoice(false);
          isTranscribingVoiceRef.current = false;
          setInterimTranscript('');
          setIsListening(false);
          setStatusMessage('');
          voiceClock.inputMode = 'direct-audio';
          const inputReadyAt = voiceClock.inputReadyAt ?? performance.now();
          if (voiceClock.speechEndDetectedAt === null) markVoiceTimelineStage(voiceClock, 'speechEndDetectedAt', inputReadyAt);
          if (voiceClock.inputReadyAt === null) markVoiceTimelineStage(voiceClock, 'inputReadyAt', inputReadyAt);
          else publishVoiceTimeline(voiceClock);
          if (profileRef.current.autoSendVoice) {
            handleSendMessageRef.current('Voice message', recording);
          } else {
            setPendingAudioMessage(recording);
            setInputText('Voice message ready to send');
          }
        },
        onError: (errMsg) => {
          voiceTurnPendingRef.current = false;
          voiceTurnStartedAtRef.current = null;
          isTranscribingVoiceRef.current = false;
          setIsTranscribingVoice(false);
          setMicError(errMsg);
          setStatusMessage('');
          setIsListening(false);
        },
        onStatusChange: (listening) => {
          setIsListening(listening);
          if (listening) {
            setStatusMessage('सुन रही हूँ, बोलो... (Listening)');
          } else {
            setInterimTranscript('');
            setStatusMessage('');
          }
        },
      });
    } finally {
      isStartingListeningRef.current = false;
    }
  }, [markVoiceTimelineStage, publishVoiceTimeline, stopSpeaking]);

  const handleToggleMic = useCallback(async () => {
    if (isTranscribingVoiceRef.current) return;
    if (isProcessingRef.current) {
      if (speechService.isSpeaking()) {
        stopSpeaking(true);
        await startListeningInternal();
      }
      return;
    }
    if (isStartingListeningRef.current) {
      audioService.stopListening();
      setInterimTranscript('');
      setStatusMessage('');
      return;
    }
    if (isListening) {
      audioService.stopListening(true);
      setIsListening(false);
      setInterimTranscript('');
      return;
    }
    await startListeningInternal();
  }, [isListening, startListeningInternal, stopSpeaking]);

  // Send message to LUNA AI Brain (single pipeline for typed AND voice text)
  const handleSendMessage = useCallback(
    async (textToSend: string, audio?: Blob) => {
      const text = audio ? '🎙️ Voice message' : textToSend.trim();
      if (!text || isProcessingRef.current) return; // duplicate-request guard

      const voiceStartedAt = voiceTurnPendingRef.current ? voiceTurnStartedAtRef.current : null;
      const voiceClock = voiceStartedAt === null ? null : voiceTimelineRef.current;
      const initialVoiceMetrics = voiceStartedAt === null ? {} : { ...voiceCaptureMetricsRef.current };
      voiceTurnPendingRef.current = false;
      voiceTurnStartedAtRef.current = null;
      voiceCaptureMetricsRef.current = {};

      stopSpeaking(true);
      setInputText('');
      setPendingAudioMessage(null);

      // Explicit name introduction only — "I am tired" never renames the user
      const lower = text.toLowerCase();
      const nameMatch = audio ? null : lower.match(/(?:mera naam|my name is|call me|naam hai)\s+([a-zA-Z\u0900-\u097F]{2,20})/i);

      if (nameMatch && nameMatch[1]) {
        const extracted = nameMatch[1].charAt(0).toUpperCase() + nameMatch[1].slice(1);
        if (extracted.toLowerCase() !== 'luna' && extracted.toLowerCase() !== 'hello') {
          setProfile((p) => ({ ...p, name: extracted, title: extracted }));
          memoryService.addMemory('personal', `User's name is ${extracted}. Always address him as ${extracted}.`);
          setMemories(memoryService.getMemories());
        }
      }

      if (isMemoryEnabled && !audio) {
        const detected = memoryService.detectMemoryIntent(text);
        if (detected.detected && detected.suggestedContent) {
          setMemorySuggestion({
            content: detected.suggestedContent,
            category: detected.suggestedCategory || 'preference',
          });
        }
      }

      const userMsg: Message = {
        id: 'msg-' + Date.now(),
        role: 'user',
        content: text,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };

      const priorMessages = messages;
      setMessages([...priorMessages, userMsg]);
      setIsProcessing(true);
      isProcessingRef.current = true;
      const startedAt = performance.now();
      let firstTextMs: number | null = null;
      setResponsePerformance({ ...EMPTY_RESPONSE_PERFORMANCE, ...initialVoiceMetrics });
      setSpeechSegmentTimings([]);
      setStatusMessage('सोच रही हूँ... (Thinking)');

      const botMsgId = 'msg-bot-' + Date.now();
      const botMsg: Message = {
        id: botMsgId,
        role: 'model',
        content: '',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        isStreaming: true,
      };
      setMessages((prev) => [...prev, botMsg]);

      let renderedTextLength = 0;
      let firstSentenceFromMicRecorded = false;
      const liveSpeech = profileRef.current.autoSpeak
        ? speechService.beginStreaming({
            ...selectedVoiceOptions(profileRef.current),
            onSegmentTiming: (timing) => {
              setSpeechSegmentTimings((current) => {
                const next = current.filter((item) => item.segment !== timing.segment);
                next.push(timing);
                return next.sort((a, b) => a.segment - b.segment).slice(-8);
              });
            },
            onRequestStart: () => {
              markVoiceTimelineStage(voiceClock, 'ttsRequestStartedAt');
              if (voiceStartedAt === null) return;
              setResponsePerformance((current) => ({
                ...current,
                ttsRequestFromMicMs: Math.round(performance.now() - voiceStartedAt),
              }));
            },
            onStart: () => {
              markVoiceTimelineStage(voiceClock, 'playbackStartedAt');
              setIsSpeaking(true);
              setResponsePerformance((current) => ({
                ...current,
                firstAudibleMs: Math.round(performance.now() - startedAt),
                ...(voiceStartedAt === null ? {} : { playbackStartFromMicMs: Math.round(performance.now() - voiceStartedAt) }),
              }));
            },
            onAudioReady: () => {
              markVoiceTimelineStage(voiceClock, 'firstAudioReadyAt');
              setResponsePerformance((current) => ({
                ...current,
                ttsAudioReadyMs: Math.round(performance.now() - startedAt),
                ...(voiceStartedAt === null ? {} : { audioReadyFromMicMs: Math.round(performance.now() - voiceStartedAt) }),
              }));
            },
            onEnd: () => {
              markVoiceTimelineStage(voiceClock, 'playbackCompletedAt');
              setIsSpeaking(false);
              setResponsePerformance((current) => ({
                ...current,
                totalMs: Math.round(performance.now() - startedAt),
                ...(voiceStartedAt === null ? {} : { completeFromMicMs: Math.round(performance.now() - voiceStartedAt) }),
              }));
              if (profileRef.current.autoListenAfterSpeak && !isProcessingRef.current) {
                startListeningInternal();
              }
            },
            onError: (info) => setVoiceEngineNotice(voiceFailureNotice(info)),
            onEngineUsed: (engine, reason) => {
              if (engine === 'webspeech') {
                const isRouteNotice = reason?.startsWith('Speech route:');
                const isVoiceRecovery = reason?.startsWith('Voice recovery:');
                setVoiceEngineNotice(isRouteNotice
                  ? `ℹ️ ${reason}`
                  : isVoiceRecovery
                    ? `⚠️ ${reason}`
                    : `⚠️ ${reason || 'Gemini voice is unavailable'} — using the selected browser voice.`);
              } else if (reason) {
                setVoiceEngineNotice(`ℹ️ ${reason}`);
              }
            },
          })
        : null;

      try {
        const activeMemories = isMemoryEnabled ? memories : [];

        const result = await chatService.sendMessage({
          message: audio ? 'Listen to this voice message and reply naturally to what the user said.' : text,
          audio,
          history: priorMessages, // previous turns only — no duplicate of the current message
          persona: currentPersona,
          userName: profile.name,
          userTitle: profile.title,
          memories: activeMemories,
          languageMode: profile.languageMode || 'hindi',
          conversationStyle: profile.conversationStyle || 'natural',
          enableSearch: profile.enableSearch,
          onRequestStart: () => {
            markVoiceTimelineStage(voiceClock, 'requestSubmittedAt');
            if (voiceStartedAt === null) return;
            setResponsePerformance((current) => ({
              ...current,
              requestSubmittedFromMicMs: Math.round(performance.now() - voiceStartedAt),
            }));
          },
          onChunk: (partialText) => {
            // Text appears the moment it streams in — never waits for TTS
            if (firstTextMs === null) {
              firstTextMs = Math.round(performance.now() - startedAt);
              markVoiceTimelineStage(voiceClock, 'firstTokenAt');
              setResponsePerformance((current) => ({
                ...current,
                firstTextMs,
                ...(voiceStartedAt === null ? {} : { firstTextFromMicMs: Math.round(performance.now() - voiceStartedAt) }),
              }));
            }
            if (!firstSentenceFromMicRecorded && /[.!?।。](?:["'”’)}\]]*)\s|\n/.test(partialText)) {
              firstSentenceFromMicRecorded = true;
              markVoiceTimelineStage(voiceClock, 'firstSentenceAt');
              if (voiceStartedAt !== null) {
                setResponsePerformance((current) => ({
                  ...current,
                  firstSentenceFromMicMs: Math.round(performance.now() - voiceStartedAt),
                }));
              }
            }
            const delta = partialText.slice(renderedTextLength);
            renderedTextLength = partialText.length;
            if (delta) liveSpeech?.push(delta);
            setMessages((prev) =>
              prev.map((m) => (m.id === botMsgId ? { ...m, content: partialText } : m))
            );
          },
          onMetrics: (metrics) => {
            setResponsePerformance((current) => ({
              ...current,
              geminiFirstTokenMs: metrics.geminiFirstTokenMs ?? current.geminiFirstTokenMs,
              geminiCompleteMs: metrics.geminiCompleteMs ?? current.geminiCompleteMs,
            }));
          },
        });

        if (voiceClock && voiceClock.firstSentenceAt === null && result.reply.trim()) {
          markVoiceTimelineStage(voiceClock, 'firstSentenceAt');
        }
        liveSpeech?.finish();

        setMessages((prev) =>
          prev.map((m) =>
            m.id === botMsgId
              ? { ...m, content: result.reply, isStreaming: false, isOfflineNotice: Boolean(result.offline) }
              : m
          )
        );

        const elapsed = Math.round(performance.now() - startedAt);
        const micElapsed = voiceStartedAt === null ? null : Math.round(performance.now() - voiceStartedAt);
        setResponsePerformance((current) => ({
          ...current,
          firstTextMs: current.firstTextMs ?? elapsed,
          ...(micElapsed === null ? {} : {
            firstTextFromMicMs: current.firstTextFromMicMs ?? micElapsed,
            completeFromMicMs: profileRef.current.autoSpeak ? current.completeFromMicMs : micElapsed,
          }),
          completeTextMs: elapsed,
          totalMs: profileRef.current.autoSpeak ? current.totalMs : elapsed,
        }));
        setStatusMessage('');
      } catch (error: any) {
        if (error instanceof ChatServiceError && error.interrupted) {
          setMessages((prev) => prev.map((m) => m.id === botMsgId
            ? { ...m, isStreaming: false, isInterrupted: true }
            : m));
          setStatusMessage('');
          return;
        }
        speechService.stop();
        console.error('Chat error:', error);
        const errorReply = error instanceof ChatServiceError
          ? error.message
          : 'LUNA का जवाब पूरा नहीं हो पाया। अपना connection check करके दोबारा try करो।';
        const partialReply = error instanceof ChatServiceError ? error.partialReply.trim() : '';
        setMessages((prev) =>
          prev.map((m) =>
            m.id === botMsgId
              ? {
                  ...m,
                  content: partialReply
                    ? `${partialReply}\n\n⚠️ Connection interrupted. This is a partial reply; ask again if you need the rest.`
                    : errorReply,
                  isStreaming: false,
                  isError: !partialReply,
                  isInterrupted: Boolean(partialReply),
                }
              : m
          )
        );
        const elapsed = Math.round(performance.now() - startedAt);
        setResponsePerformance((current) => ({
          ...current,
          completeTextMs: current.firstTextMs === null ? null : elapsed,
          totalMs: elapsed,
        }));
        setStatusMessage('');
      } finally {
        setIsProcessing(false);
        isProcessingRef.current = false;
      }
    },
    [isMemoryEnabled, messages, memories, currentPersona, profile.name, profile.title, profile.languageMode, profile.enableSearch, stopSpeaking, startListeningInternal, markVoiceTimelineStage]
  );

  const handleSendMessageRef = useRef(handleSendMessage);
  handleSendMessageRef.current = handleSendMessage;

  // Memory Operations
  const handleAddMemory = (category: MemoryCategory, content: string) => {
    memoryService.addMemory(category, content);
    setMemories(memoryService.getMemories());
  };

  const handleUpdateMemory = (id: string, content: string, category?: MemoryCategory) => {
    memoryService.updateMemory(id, content, category);
    setMemories(memoryService.getMemories());
  };

  const handleDeleteMemory = (id: string) => {
    memoryService.deleteMemory(id);
    setMemories(memoryService.getMemories());
  };

  const handleClearAllMemories = () => {
    if (window.confirm('Clear all stored memories from LUNA?')) {
      memoryService.clearAllMemories();
      setMemories([]);
    }
  };

  const handleExportMemories = () => {
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(memoryService.exportMemories());
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `luna_memories_${new Date().toISOString().slice(0, 10)}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  const handleImportMemories = (jsonStr: string) => {
    const success = memoryService.importMemories(jsonStr);
    if (success) {
      setMemories(memoryService.getMemories());
      alert('Memories imported successfully into LUNA vault.');
    } else {
      alert('Invalid JSON file format.');
    }
  };

  const handleConfirmMemorySuggestion = () => {
    if (memorySuggestion) {
      handleAddMemory(memorySuggestion.category, memorySuggestion.content);
      setMemorySuggestion(null);
    }
  };

  const handleStartFreshSession = () => {
    stopSpeaking();
    setPendingAudioMessage(null);
    setInputText('');
    setMessages([
      {
        id: 'msg-' + Date.now(),
        role: 'model',
        content: DEFAULT_GREETING,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
    ]);
    if (profile.autoSpeak) {
      speakText(DEFAULT_GREETING);
    }
  };

  const currentPersonaObj = PERSONA_CONFIGS.find((p) => p.id === currentPersona) || PERSONA_CONFIGS[0];
  const lastModelMessage = [...messages].reverse().find((m) => m.role === 'model' && m.content.trim());
  const accountModal = (forced = false) => (
    <AccountModal
      isOpen
      forced={forced}
      configurationError={cloudAccount.configurationError}
      signUpEnabled={cloudSignUpEnabled}
      session={cloudAccount.session}
      passwordRecovery={cloudAccount.passwordRecovery}
      status={cloudAccount.status}
      statusMessage={cloudAccount.statusMessage}
      cloudRecord={cloudAccount.cloudRecord}
      localMessageCount={messages.filter((message) => message.role !== 'system').length}
      localMemoryCount={memories.length}
      lastSyncedAt={cloudAccount.lastSyncedAt}
      onClose={() => setIsAccountModalOpen(false)}
      onSignIn={cloudAccount.signIn}
      onSignUp={cloudAccount.signUp}
      onResetPassword={cloudAccount.resetPassword}
      onUpdatePassword={cloudAccount.updatePassword}
      onSignOut={cloudAccount.signOut}
      onUseCloudData={cloudAccount.useCloudDataHere}
      onUploadLocalData={cloudAccount.uploadLocalData}
      onReplaceCloudData={cloudAccount.replaceCurrentCloudData}
      onResolveWithCloud={cloudAccount.resolveWithCloud}
      onResolveWithThisDevice={cloudAccount.resolveWithThisDevice}
      onSyncNow={cloudAccount.syncNow}
      onContinueLocalOnly={async () => cloudAccount.useThisDeviceOnly()}
      onSetupSync={cloudAccount.setupSyncAgain}
      onRetry={cloudAccount.retryCloudLoad}
      onStopSync={async () => cloudAccount.useThisDeviceOnly()}
    />
  );

  const accountSetupVisible = cloudAccount.configured || Boolean(cloudAccount.configurationError);
  if (accountSetupVisible && (!cloudAccount.canAccessApp || cloudAccount.passwordRecovery)) {
    return <div className="min-h-screen min-h-[100dvh] bg-[#030712] text-slate-100 flex items-center justify-center p-3">{accountModal(true)}</div>;
  }

  if (setupState.loading) {
    return <div className="min-h-screen min-h-[100dvh] bg-[#030712] text-slate-100 flex items-center justify-center"><div className="text-center"><div className="mx-auto w-9 h-9 rounded-full border-2 border-cyan-300/30 border-t-cyan-200 animate-spin" /><p className="mt-4 text-xs font-hud text-cyan-100">Preparing LUNA…</p></div></div>;
  }

  if (setupState.required) {
    return <SetupWizard onComplete={async () => {
      if (window.lunaDesktop?.isDesktop) await window.lunaDesktop.credentials.completeSetup();
      else localStorage.setItem('luna_setup_complete_v1', 'true');
      setSetupState({ loading: false, required: false });
    }} />;
  }

  const handleModeChange = (nextMode: AppMode) => {
    setMode(nextMode);
    const url = new URL(window.location.href);
    if (url.searchParams.has('mode')) {
      if (nextMode === 'chat') url.searchParams.delete('mode');
      else url.searchParams.set('mode', nextMode);
      window.history.replaceState(null, '', url);
    }
  };

  return (
    <div className="luna-app-shell relative w-full bg-[#030712] text-slate-100 flex flex-col overflow-hidden hud-grid-bg select-none">
      {/* Top Status Bar with Chat/Talk navigation */}
      <TopStatusBar
        selectedVoiceLabel={selectedLunaVoice(profile)==='v2'?'Inaya · local':selectedLunaVoice(profile)==='v1'?'Gemini · online':'ElevenLabs · online'}
        currentPersona={currentPersona}
        personaName={currentPersonaObj.name}
        memoryCount={memories.length}
        autoSpeak={profile.autoSpeak}
        onToggleAutoSpeak={toggleAutomaticSpeech}
        onOpenPersonaModal={() => setIsPersonaModalOpen(true)}
        onOpenMemoryModal={() => setIsMemoryModalOpen(true)}
        onOpenSettingsModal={() => setIsSettingsModalOpen(true)}
        isWakeLockActive={isWakeLockActive}
        connection={connection}
        mode={mode}
        onModeChange={handleModeChange}
        accountEnabled={accountSetupVisible}
        accountLabel={cloudAccount.session?.user.email || ''}
        onOpenAccount={() => setIsAccountModalOpen(true)}
      />

      <main className="luna-app-main flex-1 flex flex-col justify-between overflow-hidden relative">
        {mode === 'chat' ? (
          <>
            {/* MODE A — CHAT: premium typed-conversation experience */}
            <ChatHUD
              messages={messages}
              interimTranscript={interimTranscript}
              isListening={isListening}
              isSpeaking={isSpeaking}
              onSpeakMessage={(text) => speakText(text, true)}
              onStopSpeaking={stopSpeaking}
              onSaveToMemory={(text) => handleAddMemory('preference', text)}
              onSelectQuickPrompt={(prompt) => handleSendMessage(prompt)}
            />

            <CommandBar
              isListening={isListening}
              isSpeaking={isSpeaking}
              isProcessing={isProcessing}
              inputText={inputText}
              onInputChange={(value) => {
                setInputText(value);
                if (pendingAudioMessage) setPendingAudioMessage(null);
              }}
              onSend={() => pendingAudioMessage
                ? handleSendMessage('Voice message', pendingAudioMessage)
                : handleSendMessage(inputText)}
              languageMode={profile.languageMode}
              onChangeLanguageMode={(m) => setProfile((p) => ({ ...p, languageMode: m }))}
              enableSearch={profile.enableSearch}
              onToggleSearch={() => setProfile((p) => ({ ...p, enableSearch: !p.enableSearch }))}
              onStopSpeaking={stopSpeaking}
              onClearHistory={handleStartFreshSession}
              memorySuggestion={memorySuggestion}
              onConfirmMemorySuggestion={handleConfirmMemorySuggestion}
              onDismissMemorySuggestion={() => setMemorySuggestion(null)}
              voiceEngineNotice={voiceEngineNotice}
              onDismissVoiceNotice={() => setVoiceEngineNotice('')}
            />
          </>
        ) : (
          /* MODE B — TALK: dedicated voice companion experience */
          <TalkView
            selectedVoiceLabel={selectedLunaVoice(profile)==='v2'?'Inaya · local':selectedLunaVoice(profile)==='v1'?'Gemini · online':'ElevenLabs · online'}
            isListening={isListening}
            isTranscribing={isTranscribingVoice}
            isSpeaking={isSpeaking}
            isProcessing={isProcessing}
            interimTranscript={interimTranscript}
            statusText={statusMessage}
            lastResponse={lastModelMessage?.content || ''}
            voiceEngineNotice={voiceEngineNotice}
            micError={micError}
            isInterrupted={isInterrupted}
            responseError={Boolean(lastModelMessage?.isError)}
            onToggleMic={handleToggleMic}
            onStopSpeaking={stopSpeaking}
            onSendNow={() => pendingAudioMessage
              ? handleSendMessage('Voice message', pendingAudioMessage)
              : handleSendMessage(inputText)}
            pendingText={profile.autoSendVoice ? '' : inputText}
            connection={connection}
            languageLabel={profile.languageMode === 'english' ? 'ENG' : profile.languageMode === 'hinglish' ? 'HINGLISH' : 'हिन्दी'}
          />
        )}
      </main>

      {/* Modals */}
      <PersonaSelectorModal
        isOpen={isPersonaModalOpen}
        currentPersona={currentPersona}
        onSelectPersona={(id) => setCurrentPersona(id)}
        onClose={() => setIsPersonaModalOpen(false)}
      />

      <MemoryVaultModal
        isOpen={isMemoryModalOpen}
        memories={memories}
        isMemoryEnabled={isMemoryEnabled}
        onToggleMemoryEnabled={(val) => {
          setIsMemoryEnabled(val);
          memoryService.setMemoryEnabled(val);
        }}
        onAddMemory={handleAddMemory}
        onUpdateMemory={handleUpdateMemory}
        onDeleteMemory={handleDeleteMemory}
        onClearAll={handleClearAllMemories}
        onExport={handleExportMemories}
        onImport={handleImportMemories}
        onClose={() => setIsMemoryModalOpen(false)}
      />

      <SettingsModal
        isOpen={isSettingsModalOpen}
        profile={profile}
        onUpdateProfile={(up) => {
          if (up.lunaVoice || up.voiceEmotion || up.cloudVoiceConsent) { speechService.stop(); setIsSpeaking(false); }
          setProfile((p) => ({ ...p, ...up }));
        }}
        onCredentialSummary={(summary) => {
          if (window.lunaDesktop?.isDesktop && !summary.hasGeminiKey) {
            setSetupState({ loading: false, required: true });
          }
        }}
        onClose={() => setIsSettingsModalOpen(false)}
        memoryCount={memories.length} memoryEnabled={isMemoryEnabled}
        onOpenMemory={()=>{setIsSettingsModalOpen(false);setIsMemoryModalOpen(true);}}
        onOpenPersona={()=>{setIsSettingsModalOpen(false);setIsPersonaModalOpen(true);}}
        onOpenAccount={accountSetupVisible?()=>{setIsSettingsModalOpen(false);setIsAccountModalOpen(true);}:undefined}
        isWakeLockActive={isWakeLockActive}
        onToggleWakeLock={() => {
          setProfile((p) => ({ ...p, keepScreenAwake: !p.keepScreenAwake }));
        }}
        performanceMetrics={responsePerformance}
        speechSegmentTimings={speechSegmentTimings}
        voiceTimeline={voiceTimeline}
        buildInfo={APP_BUILD_INFO}
      />

      {accountSetupVisible && isAccountModalOpen && accountModal()}
    </div>
  );
}
