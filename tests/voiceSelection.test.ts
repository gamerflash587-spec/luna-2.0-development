import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { selectedLunaVoice, selectedVoiceOptions } from '../src/utils/voiceSelection';
import { EMOTIONS, prepareVoiceDelivery } from '../src/utils/voiceDelivery';
import { SpeechService } from '../src/services/speechService';
import { audioService } from '../src/services/audioService';

const originalFetch = globalThis.fetch;
const originalSpeak = audioService.speak;
const originalStream = audioService.beginSpeechStream;
afterEach(() => { globalThis.fetch = originalFetch; audioService.speak = originalSpeak; audioService.beginSpeechStream = originalStream; });
const tick = () => new Promise<void>(resolve => setTimeout(resolve, 5));

test('voice migration preserves explicit choices and defaults local/Auto to approved Inaya', () => {
  for (const profile of [{}, { voiceEngine: 'auto' as const }, { voiceEngine: 'offline' as const, localHindiEngine: 'indus-inaya' as const }]) assert.equal(selectedLunaVoice(profile), 'v2');
  assert.equal(selectedLunaVoice({ voiceEngine: 'gemini' }), 'v1');
  assert.equal(selectedLunaVoice({ voiceEngine: 'elevenlabs' }), 'v3');
  for (const voice of ['v1', 'v2', 'v3'] as const) {
    const profile = { lunaVoice: voice, voiceEngine: 'auto' as const };
    assert.equal(selectedLunaVoice(JSON.parse(JSON.stringify(profile))), voice);
    assert.equal(selectedVoiceOptions(profile).fallbackEngine, undefined);
  }
  assert.equal(selectedVoiceOptions({}).inayaOnly, true);
  assert.equal(selectedVoiceOptions({}).applyVerifiedHindiCorrections, false);
});

test('delivery never alters Inaya words, adds no unsupported tags, and maps only documented cloud guidance', () => {
  const text = 'Hello Aarav! आज AI, Computer और Technology की बात करेंगे।';
  for (const emotion of EMOTIONS) {
    assert.equal(prepareVoiceDelivery(text, 'v2', emotion).text, text);
    assert.equal(prepareVoiceDelivery(text, 'v2', emotion).style, undefined);
    assert.equal(prepareVoiceDelivery(text, 'v1', emotion).text, text);
  }
  assert.equal(prepareVoiceDelivery(text, 'v3', 'teasing').text, '[mischievously] ' + text);
  assert.equal(prepareVoiceDelivery(text, 'v3', 'curious').text, '[curious] ' + text);
  assert.equal(prepareVoiceDelivery(text, 'v3', 'laughing').text, '[laughs] ' + text);
  assert.equal(prepareVoiceDelivery('I am sorry you are hurt. Amazing news can wait.', 'v1').emotion, 'caring');
});

test('cloud voices make zero requests without explicit usage consent for Read Aloud and streaming', async () => {
  let requests = 0, errors = 0;
  globalThis.fetch = async () => { requests++; throw Error('Unexpected provider request'); };
  for (const voice of ['v1', 'v3'] as const) {
    const service = new SpeechService();
    const options = { ...selectedVoiceOptions({}, voice), onError: () => errors++ };
    await service.speak('Hello.', options);
    const stream = service.beginStreaming(options); stream.push('Hello. '); stream.finish();
  }
  assert.equal(requests, 0); assert.equal(errors, 4);
});

test('strict cloud errors never change provider, never call local speech, and preserve failure category', async () => {
  let localCalls = 0;
  audioService.speak = () => { localCalls++; };
  audioService.beginSpeechStream = () => { localCalls++; return { push() {}, finish() {}, cancel() {} }; };
  for (const voice of ['v1', 'v3'] as const) for (const mode of ['complete', 'stream']) {
    const requests: string[] = [], errors: string[] = [];
    globalThis.fetch = async input => { requests.push(String(input)); return Response.json({ failureCode: voice === 'v1' ? 'GEMINI_QUOTA' : 'ELEVENLABS_PLAN_RESTRICTION' }, { status: 429 }); };
    const service = new SpeechService();
    const opts = { ...selectedVoiceOptions({ cloudVoiceConsent: { v1: true, v3: true } }, voice), onError: (e: {message: string}) => errors.push(e.message) };
    if (mode === 'complete') await service.speak('Hello.', opts);
    else { const stream = service.beginStreaming(opts); stream.push('Hello. '); stream.finish(); }
    for (let i = 0; i < 50 && !errors.length; i++) await tick();
    assert.equal(requests.length, 1); assert.equal(localCalls, 0);
    assert.match(errors[0], voice === 'v1' ? /quota/ : /plan/);
    assert.equal(service.isSpeaking(), false);
    // A permanent restriction is not retried for every new sentence/reply.
    await service.speak('Again.', opts); await tick();
    assert.equal(requests.length, 1);
    service.stop();
  }
});

test('strict playback rejection never falls back to another speaker', async () => {
  const originalAudio = Object.getOwnPropertyDescriptor(globalThis, 'Audio');
  let local = 0, error = '';
  audioService.speak = () => local++;
  Object.defineProperty(globalThis, 'Audio', { configurable: true, value: class {
    preload = ''; src = ''; onended: any; onerror: any; onplaying: any;
    play() { return Promise.reject(Error('Autoplay denied')); } pause() {} load() {}
  }});
  globalThis.fetch = async () => new Response(new Blob(['test audio']));
  const service = new SpeechService();
  try {
    await service.speak('Hello.', { ...selectedVoiceOptions({ cloudVoiceConsent: { v1: true } }, 'v1'), onError: e => { error = e.message; } });
    for (let i = 0; i < 50 && !error; i++) await tick();
    assert.match(error, /blocked/); assert.equal(local, 0); assert.equal(service.isSpeaking(), false);
  } finally { service.stop(); if (originalAudio) Object.defineProperty(globalThis, 'Audio', originalAudio); else Reflect.deleteProperty(globalThis, 'Audio'); }
});
