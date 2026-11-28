import assert from 'node:assert/strict';
import test from 'node:test';
import { createVoiceTimelineClock, getVoiceTimelineReadout } from '../src/utils/voiceTiming';

test('voice stages are measured from the last microphone activity without recording conversation text', () => {
  const clock = createVoiceTimelineClock('voice-test-1');
  clock.inputMode = 'direct-audio';
  clock.lastSpeechActivityAt = 1000;
  clock.speechEndDetectedAt = 1500;
  clock.inputReadyAt = 1600;
  clock.requestSubmittedAt = 1700;
  clock.firstTokenAt = 2900;
  clock.firstSentenceAt = 3100;
  clock.ttsRequestStartedAt = 3150;
  clock.firstAudioReadyAt = 4300;
  clock.playbackStartedAt = 4450;
  clock.playbackCompletedAt = 7000;

  assert.deepEqual(getVoiceTimelineReadout(clock), {
    requestId: 'voice-test-1',
    inputMode: 'direct-audio',
    t0Detected: true,
    t1EndOfTurnMs: 500,
    t2InputReadyMs: 600,
    t3RequestSubmittedMs: 700,
    t4FirstTokenMs: 1900,
    t5FirstSentenceMs: 2100,
    t6TtsRequestMs: 2150,
    t7FirstAudioReadyMs: 3300,
    t8PlaybackStartedMs: 3450,
    t9PlaybackCompletedMs: 6000,
  });
});

test('voice timing hides stages that arrive before its origin or were never observed', () => {
  const clock = createVoiceTimelineClock('voice-test-2');
  clock.lastSpeechActivityAt = 2000;
  clock.firstTokenAt = 1999;

  const readout = getVoiceTimelineReadout(clock);
  assert.equal(readout.t0Detected, true);
  assert.equal(readout.t4FirstTokenMs, null);
  assert.equal(readout.t8PlaybackStartedMs, null);
});
