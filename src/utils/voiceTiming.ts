export type VoiceInputMode = 'browser-transcript' | 'direct-audio';

export type VoiceTimelineEvent =
  | 'speechEndDetectedAt'
  | 'inputReadyAt'
  | 'requestSubmittedAt'
  | 'firstTokenAt'
  | 'firstSentenceAt'
  | 'ttsRequestStartedAt'
  | 'firstAudioReadyAt'
  | 'playbackStartedAt'
  | 'playbackCompletedAt';

export interface VoiceTimelineClock {
  requestId: string;
  inputMode: VoiceInputMode | null;
  lastSpeechActivityAt: number | null;
  speechEndDetectedAt: number | null;
  inputReadyAt: number | null;
  requestSubmittedAt: number | null;
  firstTokenAt: number | null;
  firstSentenceAt: number | null;
  ttsRequestStartedAt: number | null;
  firstAudioReadyAt: number | null;
  playbackStartedAt: number | null;
  playbackCompletedAt: number | null;
}

export interface VoiceTimelineReadout {
  requestId: string | null;
  inputMode: VoiceInputMode | null;
  t0Detected: boolean;
  t1EndOfTurnMs: number | null;
  t2InputReadyMs: number | null;
  t3RequestSubmittedMs: number | null;
  t4FirstTokenMs: number | null;
  t5FirstSentenceMs: number | null;
  t6TtsRequestMs: number | null;
  t7FirstAudioReadyMs: number | null;
  t8PlaybackStartedMs: number | null;
  t9PlaybackCompletedMs: number | null;
}

export function createVoiceRequestId(): string {
  try {
    if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  } catch {}
  return `voice-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createVoiceTimelineClock(requestId = createVoiceRequestId()): VoiceTimelineClock {
  return {
    requestId,
    inputMode: null,
    lastSpeechActivityAt: null,
    speechEndDetectedAt: null,
    inputReadyAt: null,
    requestSubmittedAt: null,
    firstTokenAt: null,
    firstSentenceAt: null,
    ttsRequestStartedAt: null,
    firstAudioReadyAt: null,
    playbackStartedAt: null,
    playbackCompletedAt: null,
  };
}

function elapsedFromSpeechActivity(clock: VoiceTimelineClock, eventAt: number | null): number | null {
  if (clock.lastSpeechActivityAt === null || eventAt === null || !Number.isFinite(eventAt)) return null;
  const elapsed = Math.round(eventAt - clock.lastSpeechActivityAt);
  return elapsed >= 0 ? elapsed : null;
}

export function getVoiceTimelineReadout(clock: VoiceTimelineClock | null): VoiceTimelineReadout {
  if (!clock) {
    return {
      requestId: null,
      inputMode: null,
      t0Detected: false,
      t1EndOfTurnMs: null,
      t2InputReadyMs: null,
      t3RequestSubmittedMs: null,
      t4FirstTokenMs: null,
      t5FirstSentenceMs: null,
      t6TtsRequestMs: null,
      t7FirstAudioReadyMs: null,
      t8PlaybackStartedMs: null,
      t9PlaybackCompletedMs: null,
    };
  }

  return {
    requestId: clock.requestId,
    inputMode: clock.inputMode,
    t0Detected: clock.lastSpeechActivityAt !== null,
    t1EndOfTurnMs: elapsedFromSpeechActivity(clock, clock.speechEndDetectedAt),
    t2InputReadyMs: elapsedFromSpeechActivity(clock, clock.inputReadyAt),
    t3RequestSubmittedMs: elapsedFromSpeechActivity(clock, clock.requestSubmittedAt),
    t4FirstTokenMs: elapsedFromSpeechActivity(clock, clock.firstTokenAt),
    t5FirstSentenceMs: elapsedFromSpeechActivity(clock, clock.firstSentenceAt),
    t6TtsRequestMs: elapsedFromSpeechActivity(clock, clock.ttsRequestStartedAt),
    t7FirstAudioReadyMs: elapsedFromSpeechActivity(clock, clock.firstAudioReadyAt),
    t8PlaybackStartedMs: elapsedFromSpeechActivity(clock, clock.playbackStartedAt),
    t9PlaybackCompletedMs: elapsedFromSpeechActivity(clock, clock.playbackCompletedAt),
  };
}
