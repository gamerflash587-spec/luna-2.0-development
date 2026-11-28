import test from 'node:test';
import assert from 'node:assert/strict';
import { audioService } from '../src/services/audioService';
import { boundInayaSegments } from '../src/utils/hindiPronunciation';

const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0));
const options = { kokoroHindi: true, localHindiEngine: 'indus-inaya' as const, offlineOnly: true };

test('V2 routes English and mixed replies through Inaya in both complete and streaming speech', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const submitted: string[] = [];
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    AudioContext: class { state = 'running'; },
    lunaDesktop: { indus: { cancelAll: async () => {}, synthesize: async (text: string) => { submitted.push(text); throw Error('Test worker stops before playback'); } } },
  }});
  try {
    for (const text of ['Hello Aarav. Your interest in AI and technology makes sense.', 'Hello! आज हम साथ बात करेंगे। Good morning.']) {
      for (const mode of ['read', 'stream']) {
        submitted.length = 0;
        await new Promise<void>(resolve => {
          const opts = { ...options, inayaOnly: true, applyVerifiedHindiCorrections: false, applyRomanizedHindiDictionary: false, onEnd: resolve, onError() {} };
          if (mode === 'read') audioService.speak(text, opts);
          else { const stream = audioService.beginSpeechStream(opts); stream.push(text); stream.finish(); }
        });
        assert.equal(submitted.join(' '), text);
      }
    }
  } finally { audioService.stopSpeaking(); if (original) Object.defineProperty(globalThis, 'window', original); else Reflect.deleteProperty(globalThis, 'window'); }
});

test('long Inaya replies retain every word and fit the IPC limit in Read Aloud and streaming', async () => {
  const text = 'आज हम साथ बैठकर बात करेंगे '.repeat(90).trimEnd() + '।';
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const submitted: string[] = [];
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    AudioContext: class { state = 'running'; },
    lunaDesktop: { indus: {
      synthesize: async (part: string) => { submitted.push(part); throw Error('End of submission probe'); },
      cancelAll: async () => {},
    } },
  } });
  try {
    for (const mode of ['read', 'stream']) {
      submitted.length = 0;
      await new Promise<void>(resolve => {
        const probe = { ...options, onEnd: resolve };
        if (mode === 'read') audioService.speak(text, probe);
        else { const stream = audioService.beginSpeechStream(probe); stream.push(text); stream.finish(); }
      });
      assert.ok(submitted.length > 1);
      assert.ok(submitted.every(part => part.length <= 1800));
      assert.equal(submitted.join(' '), text);
    }
    const unspaced = 'स्त्री'.repeat(600);
    const chunks = boundInayaSegments([{ text: unspaced, language: 'hi' }]);
    assert.equal(chunks.map(part => part.text).join(''), unspaced);
    assert.ok(chunks.every(part => part.text.length <= 520 && /^(स्त्री)+$/u.test(part.text)));
  } finally {
    audioService.stopSpeaking();
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('a drained Inaya segment advances to prefetched audio without a silence timer', async () => {
  // Only the model and output device are replaced. Drive the audio device's
  // ended event after both segments have actually passed through prefetch.
  const fresh = new (audioService.constructor as new () => typeof audioService)();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const sources: { onended?: () => void }[] = [];
  const scheduledBeforeCompletion: number[] = [];
  const packet = Buffer.alloc(46);
  packet.write('RIFF'); packet.writeUInt32LE(38, 4); packet.write('WAVEfmt ', 8);
  packet.writeUInt32LE(16, 16); packet.writeUInt16LE(1, 20); packet.writeUInt16LE(1, 22);
  packet.writeUInt32LE(24000, 24); packet.writeUInt32LE(48000, 28);
  packet.writeUInt16LE(2, 32); packet.writeUInt16LE(16, 34); packet.write('data', 36); packet.writeUInt32LE(2, 40);
  class Playback {
    state = 'running'; currentTime = 1;
    createBuffer() { return { getChannelData: () => new Float32Array(1), duration: 1 / 24000 }; }
    createBufferSource() {
      const source = { onended: undefined, connect() {}, disconnect() {}, start() {}, stop() {} };
      sources.push(source);
      return source;
    }
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { AudioContext: Playback,
    lunaDesktop: { indus: {
      synthesize: async (_text: string, receive: (chunk: unknown) => void) => {
        receive({ index: 0, audio: packet, mimeType: 'audio/wav' });
        await Promise.resolve();
        scheduledBeforeCompletion.push(sources.length);
        return { chunkCount: 1, sampleRate: 24000 };
      }, cancelAll: async () => {},
    } },
  } });
  try {
    const stream = fresh.beginSpeechStream(options);
    stream.push('पहली बात।'); stream.push('दूसरी बात।'); stream.finish();
    await tick();
    assert.equal(scheduledBeforeCompletion[0], 0, 'a short first frame stays buffered until completion or more PCM');
    assert.equal(sources.length, 1);
    sources[0].onended!();
    await Promise.resolve();
    assert.equal(sources.length, 2);
    sources[1].onended!();
    await Promise.resolve();
  } finally {
    fresh.stopSpeaking();
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('late cancellation of the old run does not deregister the replacement request', async () => {
  const rejectors: ((error: Error) => void)[] = [];
  let cancellations = 0;
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { AudioContext: class { state = 'running'; },
    lunaDesktop: { indus: {
      synthesize: () => new Promise((_, reject) => rejectors.push(reject)),
      cancelAll: async () => { cancellations++; },
    } },
  } });
  try {
    audioService.speak('पहली बात।', options);
    audioService.speak('दूसरी बात।', options);
    assert.equal(rejectors.length, 2);
    rejectors[0](new Error('Cancelled'));
    await tick();
    audioService.stopSpeaking();
    assert.equal(cancellations, 2, 'Stop must still reach the replacement worker request');
  } finally {
    audioService.stopSpeaking();
    rejectors.forEach(reject => reject(new Error('Cancelled')));
    await tick();
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('an invalid first audio packet reports failure and drains a multi-segment queue', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { AudioContext: class { state = 'running'; },
    lunaDesktop: { indus: {
      synthesize: async (_text: string, receive: (chunk: unknown) => void) => {
        receive({ index: 0, mimeType: 'audio/wav', audio: new Uint8Array(48) });
        throw new Error('Rejected packet');
      },
      cancelAll: async () => {},
    } },
  } });
  try {
    let finished = false, failures = 0;
    const stream = audioService.beginSpeechStream({ ...options,
      onError: () => { failures++; }, onEnd: () => { finished = true; },
    });
    stream.push('नमस्ते। फिर मिलेंगे।');
    stream.finish();
    await new Promise(resolve => setTimeout(resolve, 250));
    assert.equal(finished, true);
    assert.equal(failures, 1);
  } finally {
    audioService.stopSpeaking();
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
