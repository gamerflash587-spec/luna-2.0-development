import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  audioService,
  getRecognitionSilenceAction,
  getSpeechSynthesisVoiceCandidates,
  parseRecognitionResults,
  speechSynthesisWatchdogTimeoutMs,
  selectSpeechSynthesisVoice,
  splitSpeechTextByLanguage,
  RECOGNITION_FINALIZATION_TIMEOUT_MS,
  SPEECH_END_SILENCE_MS,
  type VoiceCaptureTiming,
} from '../src/services/audioService';
import { SpeechService } from '../src/services/speechService';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const originalFetch = globalThis.fetch;
const originalStopSpeaking = audioService.stopSpeaking;
const originalBrowserSpeak = audioService.speak;
const originalBrowserBeginSpeechStream = audioService.beginSpeechStream;
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const originalMediaRecorder = Object.getOwnPropertyDescriptor(globalThis, 'MediaRecorder');
const originalAudio = Object.getOwnPropertyDescriptor(globalThis, 'Audio');
const originalAudioContext = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext');
const originalMediaSource = Object.getOwnPropertyDescriptor(globalThis, 'MediaSource');

afterEach(() => {
  globalThis.fetch = originalFetch;
  audioService.stopSpeaking = originalStopSpeaking;
  audioService.speak = originalBrowserSpeak;
  audioService.beginSpeechStream = originalBrowserBeginSpeechStream;
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
  else Reflect.deleteProperty(globalThis, 'window');
  if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
  else Reflect.deleteProperty(globalThis, 'navigator');
  if (originalMediaRecorder) Object.defineProperty(globalThis, 'MediaRecorder', originalMediaRecorder);
  else Reflect.deleteProperty(globalThis, 'MediaRecorder');
  if (originalAudio) Object.defineProperty(globalThis, 'Audio', originalAudio);
  else Reflect.deleteProperty(globalThis, 'Audio');
  if (originalAudioContext) Object.defineProperty(globalThis, 'AudioContext', originalAudioContext);
  else Reflect.deleteProperty(globalThis, 'AudioContext');
  if (originalMediaSource) Object.defineProperty(globalThis, 'MediaSource', originalMediaSource);
  else Reflect.deleteProperty(globalThis, 'MediaSource');
});

test('voice replication refuses to upload audio without explicit confirmation', { skip: !existsSync(path.join(projectRoot, 'scripts/create-luna-voice.mjs')) ? 'Private-recording helper intentionally held out of sanitized export' : false }, () => {
  const result = spawnSync(process.execPath, ['scripts/create-luna-voice.mjs'], {
    cwd: projectRoot,
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /sends both the source recording and consent recording to Google/i);
  assert.match(result.stderr, /No audio was uploaded/i);
  assert.match(result.stderr, /--confirm-google-voice-upload/);
  assert.doesNotMatch(result.stderr, /GEMINI_API_KEY/);
});

test('voice preparation refuses to replace a previously generated private sample', { skip: !existsSync(path.join(projectRoot, 'scripts/prepare-voice-sample.mjs')) ? 'Private-recording helper intentionally held out of sanitized export' : false }, () => {
  const referencePath = path.join(projectRoot, 'assets', 'voice', 'luna_reference.wav');
  const script = readFileSync(path.join(projectRoot, 'scripts', 'prepare-voice-sample.mjs'), 'utf8');
  assert.match(script, /fs\.existsSync\(outFile\)[\s\S]*refusing to overwrite/i);
  assert.match(script, /'-n'/);

  if (!existsSync(referencePath)) return;
  const result = spawnSync(process.execPath, ['scripts/prepare-voice-sample.mjs'], {
    cwd: projectRoot,
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /refusing to overwrite the existing private reference recording/i);
});

test('recognition results retain every final segment and separate interim text', () => {
  const parsed = parseRecognitionResults([
    Object.assign({ 0: { transcript: 'पहला भाग' } }, { isFinal: true }),
    Object.assign({ 0: { transcript: 'दूसरा भाग' } }, { isFinal: true }),
    Object.assign({ 0: { transcript: 'अभी बोल रही हूँ' } }, { isFinal: false }),
  ]);
  assert.deepEqual(parsed, {
    finalText: 'पहला भाग दूसरा भाग',
    interimText: 'अभी बोल रही हूँ',
  });
});

test('speech-end policy submits final text and asks the browser to finalize interim text', () => {
  assert.equal(SPEECH_END_SILENCE_MS, 650);
  assert.equal(RECOGNITION_FINALIZATION_TIMEOUT_MS, 2500);
  assert.equal(getRecognitionSilenceAction('final text', 'new interim'), 'submit-final');
  assert.equal(getRecognitionSilenceAction('', 'new interim'), 'request-finalization');
  assert.equal(getRecognitionSilenceAction('', ''), 'none');
});

test('silence requests final recognition instead of waiting indefinitely for a network recognizer', async () => {
  let recognition: any;
  let stopCalls = 0;
  class FakeRecognition {
    onstart: (() => void) | null = null;
    onresult: ((event: any) => void) | null = null;
    onerror: ((event: any) => void) | null = null;
    onend: (() => void) | null = null;
    start() { recognition = this; this.onstart?.(); }
    stop() { stopCalls++; }
  }

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { SpeechRecognition: FakeRecognition, dispatchEvent: () => true },
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) } },
  });
  const finalTexts: string[] = [];
  const timings: VoiceCaptureTiming[] = [];
  await audioService.startListening({
    onInterim: () => {},
    onFinal: (text) => finalTexts.push(text),
    onTiming: (timing) => timings.push(timing),
    onError: (error) => assert.fail(error),
    onStatusChange: () => {},
  });
  recognition.onresult({ results: [Object.assign({ 0: { transcript: 'hello Luna' } }, { isFinal: false })] });
  await new Promise((resolve) => setTimeout(resolve, SPEECH_END_SILENCE_MS + 80));
  assert.ok(stopCalls >= 1, 'recognition.stop() should be requested after silence');
  assert.deepEqual(finalTexts, [], 'interim text must not be submitted as a final transcript');
  assert.ok(timings.some((timing) => timing.endpointSilenceMs === SPEECH_END_SILENCE_MS));

  recognition.onresult({ results: [Object.assign({ 0: { transcript: 'hello Luna' } }, { isFinal: true })] });
  assert.deepEqual(finalTexts, ['hello Luna']);
  assert.ok(timings.some((timing) => typeof timing.recognitionFinalizeMs === 'number'));
});

test('spoken text strips technical markdown while retaining readable code markers', () => {
  const spoken = audioService.sanitizeTextForSpeech('## Hey **yaar**\n```ts\nconst x = 1;\n```');
  assert.equal(spoken, 'Hey yaar कोड उदाहरण');
  assert.doesNotMatch(spoken, /[`*_#]/);
});

test('manual microphone stop submits finalized text once and never submits interim text', async () => {
  let recognition: any;
  class FakeRecognition {
    onstart: (() => void) | null = null;
    onresult: ((event: any) => void) | null = null;
    onerror: ((event: any) => void) | null = null;
    onend: (() => void) | null = null;
    start() { recognition = this; }
    stop() {}
  }

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { SpeechRecognition: FakeRecognition, dispatchEvent: () => true },
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) } },
  });
  const finalTexts: string[] = [];
  await audioService.startListening({
    onInterim: () => {},
    onFinal: (text) => finalTexts.push(text),
    onError: (error) => assert.fail(error),
    onStatusChange: () => {},
  });
  recognition.onresult({ results: [Object.assign({ 0: { transcript: 'पूरा वाक्य' } }, { isFinal: true })] });
  audioService.stopListening(true);
  recognition.onend?.();
  assert.deepEqual(finalTexts, ['पूरा वाक्य']);

  await audioService.startListening({
    onInterim: () => {},
    onFinal: (text) => finalTexts.push(text),
    onError: (error) => assert.fail(error),
    onStatusChange: () => {},
  });
  recognition.onresult({ results: [Object.assign({ 0: { transcript: 'अधूरा शब्द' } }, { isFinal: false })] });
  recognition.onend?.();
  assert.deepEqual(finalTexts, ['पूरा वाक्य']);
});

test('browser network recognition error explains that the browser speech service failed', async () => {
  let recognition: any;
  class FakeRecognition {
    onstart: (() => void) | null = null;
    onresult: ((event: any) => void) | null = null;
    onerror: ((event: any) => void) | null = null;
    onend: (() => void) | null = null;
    start() { recognition = this; }
    stop() {}
  }

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { SpeechRecognition: FakeRecognition, dispatchEvent: () => true },
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) } },
  });
  const errors: string[] = [];
  await audioService.startListening({
    onInterim: () => {},
    onFinal: () => {},
    onError: (error) => errors.push(error),
    onStatusChange: () => {},
  });
  recognition.onerror({ error: 'network' });
  assert.match(errors[0], /browser speech-recognition network service failed/i);
  assert.doesNotMatch(errors[0], /^Voice note: network$/);
});

test('stopping while microphone permission is pending releases the late stream', async () => {
  let resolveAccess!: (stream: any) => void;
  let stoppedTracks = 0;
  class FakeRecognition {
    onstart: (() => void) | null = null;
    onresult: ((event: any) => void) | null = null;
    onerror: ((event: any) => void) | null = null;
    onend: (() => void) | null = null;
    start() { assert.fail('recognition must not start after cancellation'); }
    stop() {}
  }

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { SpeechRecognition: FakeRecognition, dispatchEvent: () => true },
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: () => new Promise((resolve) => { resolveAccess = resolve; }) } },
  });
  const start = audioService.startListening({ onInterim: () => {}, onFinal: () => {}, onError: () => {}, onStatusChange: () => {} });
  audioService.stopListening();
  resolveAccess({ getTracks: () => [{ stop: () => { stoppedTracks++; } }] });
  assert.equal(await start, false);
  assert.equal(stoppedTracks, 1);
});

test('Windows microphone recording skips the transcription request and sends its audio to chat', async () => {
  const originalFetch = globalThis.fetch;
  const requests: any[] = [];
  globalThis.fetch = async (input, init) => {
    requests.push({ input: String(input), body: JSON.parse(String(init?.body || '{}')) });
    return Response.json({ transcript: 'नमस्ते, LUNA.' });
  };

  class FakeMediaRecorder {
    static isTypeSupported() { return true; }
    state = 'inactive';
    mimeType: string;
    ondataavailable: ((event: any) => void) | null = null;
    onstop: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(_stream: any, options?: any) { this.mimeType = options?.mimeType || 'audio/webm'; }
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      this.ondataavailable?.({ data: new Blob([new Uint8Array(1200)], { type: this.mimeType }) });
      this.onstop?.();
    }
  }

  Object.defineProperty(globalThis, 'MediaRecorder', { configurable: true, value: FakeMediaRecorder });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { location: { hostname: '127.0.0.1', search: '?desktop=1' }, dispatchEvent: () => true },
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } },
  });

  const finalTexts: string[] = [];
  const recordings: Blob[] = [];
  const statuses: boolean[] = [];
  try {
    assert.equal(audioService.usesDirectAudioChat(), true);
    assert.equal(await audioService.startListening({
      languageMode: 'hinglish',
      onInterim: () => {},
      onFinal: (text) => finalTexts.push(text),
      onAudioFinal: (recording) => recordings.push(recording),
      onError: (error) => assert.fail(error),
      onStatusChange: (listening) => statuses.push(listening),
    }), true);

    audioService.stopListening(true);
    for (let i = 0; i < 8 && finalTexts.length === 0; i++) await new Promise<void>((resolve) => setImmediate(resolve));

    assert.deepEqual(finalTexts, []);
    assert.equal(recordings.length, 1);
    assert.equal(recordings[0].type, 'audio/webm;codecs=opus');
    assert.equal(recordings[0].size, 1200);
    assert.deepEqual(statuses, [true, false]);
    assert.equal(requests.length, 0, 'microphone stop must not create a separate Gemini transcription request');
  } finally {
    globalThis.fetch = originalFetch;
    audioService.stopListening();
  }
});

test('a stopped voice request cannot start playback after its health probe resolves', async () => {
  let resolveHealth!: (response: Response) => void;
  const spokenWith: string[] = [];
  globalThis.fetch = () => new Promise((resolve) => { resolveHealth = resolve; });
  audioService.stopSpeaking = () => {};
  audioService.speak = (_text, options) => {
    spokenWith.push('webspeech');
    options?.onEnd?.();
  };

  const service = new SpeechService();
  const pending = service.speak('Hello LUNA.', {
    engine: 'gemini',
    onEngineUsed: (engine) => spokenWith.push(engine),
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  service.stop();
  resolveHealth(Response.json({ geminiReachable: false }));
  await pending;
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(spokenWith, []);
});

test('a stopped voice request ignores an audio response arriving after cancellation', async () => {
  let resolveTts!: (response: Response) => void;
  let objectUrlsCreated = 0;
  const originalCreateObjectUrl = URL.createObjectURL;
  const spokenWith: string[] = [];
  globalThis.fetch = (input) => {
    if (String(input).includes('/api/health')) return Promise.resolve(Response.json({ geminiReachable: true }));
    return new Promise((resolve) => { resolveTts = resolve; });
  };
  URL.createObjectURL = () => {
    objectUrlsCreated++;
    return 'blob:test';
  };
  audioService.stopSpeaking = () => {};
  audioService.speak = () => { spokenWith.push('webspeech'); };

  try {
    const service = new SpeechService();
    await service.speak('Hello LUNA.', { engine: 'gemini' });
    while (!resolveTts) await new Promise<void>((resolve) => setImmediate(resolve));
    service.stop();
    resolveTts(new Response(new Blob(['mock audio'])));
    await new Promise<void>((resolve) => setImmediate(resolve));
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(objectUrlsCreated, 0);
    assert.deepEqual(spokenWith, []);
  } finally {
    URL.createObjectURL = originalCreateObjectUrl;
  }
});

test('browser speech synthesis errors are reported instead of appearing successful', async () => {
  let browserOptions: any;
  audioService.speak = (_text, options) => { browserOptions = options; };
  const service = new SpeechService();
  const failures: any[] = [];
  let ended = 0;
  await service.speak('Hello LUNA.', {
    engine: 'webspeech',
    onError: (info) => failures.push(info),
    onEnd: () => { ended++; },
  });
  browserOptions.onError?.();
  assert.equal(failures.length, 1);
  assert.equal(failures[0].failedChunks, 1);
  assert.equal(ended, 1);
});

test('Gemini speech onStart fires only after the audio element reports playback', async () => {
  let resolveTts!: (response: Response) => void;
  let startCount = 0;
  const audioInstances: any[] = [];
  const originalCreateObjectUrl = URL.createObjectURL;
  class FakeAudio {
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onplaying: (() => void) | null = null;
    src = '';
    paused = true;
    constructor(source: string) { this.src = source; audioInstances.push(this); }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  Object.defineProperty(globalThis, 'Audio', { configurable: true, value: FakeAudio });
  URL.createObjectURL = () => 'blob:playback-test';
  globalThis.fetch = (input) => String(input).includes('/api/health')
    ? Promise.resolve(Response.json({ geminiReachable: true }))
    : new Promise((resolve) => { resolveTts = resolve; });

  try {
    const service = new SpeechService();
    const pending = service.speak('Hello LUNA.', { engine: 'gemini', onStart: () => { startCount++; } });
    await pending;
    while (!resolveTts) await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(startCount, 0);
    resolveTts(new Response(new Blob(['test wav'])));
    for (let i = 0; i < 8 && audioInstances.length === 0; i++) await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(startCount, 0);
    audioInstances[0].onplaying?.();
    assert.equal(startCount, 1);
    service.stop();
  } finally {
    URL.createObjectURL = originalCreateObjectUrl;
  }
});

test('live speech requests the first completed sentence before Gemini finishes the full reply', async () => {
  const originalCreateObjectUrl = URL.createObjectURL;
  const ttsTexts: string[] = [];
  const audioInstances: any[] = [];
  class FakeAudio {
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onplaying: (() => void) | null = null;
    src: string;
    paused = true;
    constructor(source: string) { this.src = source; audioInstances.push(this); }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  Object.defineProperty(globalThis, 'Audio', { configurable: true, value: FakeAudio });
  URL.createObjectURL = () => `blob:live-sentence-${ttsTexts.length}`;
  globalThis.fetch = async (input, init) => {
    if (!String(input).includes('/api/tts')) return Response.json({ geminiReachable: true });
    ttsTexts.push(JSON.parse(String(init?.body)).text);
    return new Response(new Blob(['mock wav']));
  };
  audioService.stopSpeaking = () => {};

  try {
    const service = new SpeechService();
    const speech = service.beginStreaming({ engine: 'gemini' });
    speech.push('First sentence. ');
    for (let i = 0; i < 12 && ttsTexts.length === 0; i++) await new Promise<void>((resolve) => setImmediate(resolve));

    assert.deepEqual(ttsTexts, ['First sentence.']);
    for (let i = 0; i < 12 && audioInstances.length === 0; i++) await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(audioInstances.length, 1);

    speech.push('Second sentence. ');
    speech.finish();
    for (let i = 0; i < 12 && ttsTexts.length < 2; i++) await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(ttsTexts, ['First sentence.', 'Second sentence.']);
    assert.equal(audioInstances.length, 1, 'the second clip waits for the first clip to end');

    audioInstances[0].onended?.();
    await new Promise<void>((resolve) => setTimeout(resolve, 140));
    assert.equal(audioInstances.length, 2);
    service.stop();
  } finally {
    URL.createObjectURL = originalCreateObjectUrl;
  }
});

test('live speech keeps first-sentence latency while batching later sentences into fewer TTS requests', async () => {
  const originalFetch = globalThis.fetch;
  const originalCreateObjectUrl = URL.createObjectURL;
  const originalStopSpeaking = audioService.stopSpeaking;
  const ttsTexts: string[] = [];
  class FakeAudio {
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onplaying: (() => void) | null = null;
    src: string;
    paused = true;
    constructor(source: string) { this.src = source; }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  Object.defineProperty(globalThis, 'Audio', { configurable: true, value: FakeAudio });
  URL.createObjectURL = () => `blob:batched-${ttsTexts.length}`;
  audioService.stopSpeaking = () => {};
  globalThis.fetch = async (input, init) => {
    ttsTexts.push(JSON.parse(String(init?.body || '{}')).text);
    return new Response(new Blob(['mock wav']));
  };

  try {
    const service = new SpeechService();
    const speech = service.beginStreaming({ engine: 'gemini' });
    speech.push('First sentence. Second sentence. Third sentence. ');
    speech.finish();
    for (let i = 0; i < 20 && ttsTexts.length < 2; i++) await new Promise<void>((resolve) => setImmediate(resolve));

    assert.deepEqual(ttsTexts, ['First sentence.', 'Second sentence. Third sentence.']);
    service.stop();
  } finally {
    globalThis.fetch = originalFetch;
    URL.createObjectURL = originalCreateObjectUrl;
    audioService.stopSpeaking = originalStopSpeaking;
  }
});

test('live speech keeps at most one provider TTS request active per reply', async () => {
  const originalCreateObjectUrl = URL.createObjectURL;
  const originalStopSpeaking = audioService.stopSpeaking;
  const audioInstances: any[] = [];
  const pendingTts: Array<(response: Response) => void> = [];
  let activeTts = 0;
  let maximumActiveTts = 0;
  class FakeAudio {
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onplaying: (() => void) | null = null;
    src: string;
    paused = true;
    constructor(source: string) { this.src = source; audioInstances.push(this); }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  Object.defineProperty(globalThis, 'MediaSource', { configurable: true, value: undefined });
  Object.defineProperty(globalThis, 'Audio', { configurable: true, value: FakeAudio });
  URL.createObjectURL = () => `blob:serial-${audioInstances.length}`;
  audioService.stopSpeaking = () => {};
  globalThis.fetch = (input) => {
    if (String(input) === '/api/health') return Promise.resolve(Response.json({ geminiReachable: true }));
    activeTts++;
    maximumActiveTts = Math.max(maximumActiveTts, activeTts);
    return new Promise((resolve) => pendingTts.push((response) => {
      activeTts--;
      resolve(response);
    }));
  };

  try {
    const service = new SpeechService();
    const speech = service.beginStreaming({ engine: 'gemini' });
    speech.push('First sentence. Second sentence. Third sentence. ');
    speech.finish();
    for (let i = 0; i < 30 && pendingTts.length < 1; i++) await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(pendingTts.length, 1);
    for (let i = 0; i < 8; i++) await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(pendingTts.length, 1, 'later sentences wait for the first provider request');
    assert.equal(maximumActiveTts, 1);

    pendingTts[0](new Response(new Blob(['first mock audio'])));
    for (let i = 0; i < 30 && pendingTts.length < 2; i++) await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(pendingTts.length, 2);
    assert.equal(maximumActiveTts, 1);
    pendingTts[1](new Response(new Blob(['second mock audio'])));
    service.stop();
  } finally {
    globalThis.fetch = originalFetch;
    URL.createObjectURL = originalCreateObjectUrl;
    audioService.stopSpeaking = originalStopSpeaking;
  }
});

test('streaming voice falls back from the last completed audio chunk when a later TTS request fails', async () => {
  const originalFetch = globalThis.fetch;
  const originalCreateObjectUrl = URL.createObjectURL;
  const originalStopSpeaking = audioService.stopSpeaking;
  const originalBeginSpeechStream = audioService.beginSpeechStream;
  const audioInstances: any[] = [];
  const browserChunks: string[] = [];
  let failSecondTts!: (response: Response) => void;
  let ttsCount = 0;
  class FakeAudio {
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onplaying: (() => void) | null = null;
    src: string;
    paused = true;
    constructor(source: string) { this.src = source; audioInstances.push(this); }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  Object.defineProperty(globalThis, 'Audio', { configurable: true, value: FakeAudio });
  URL.createObjectURL = () => 'blob:fallback-resume';
  audioService.stopSpeaking = () => {};
  audioService.beginSpeechStream = ((options: any) => ({
    push: (text: string) => browserChunks.push(text),
    finish: () => {},
    cancel: () => {},
  })) as any;
  globalThis.fetch = (input, init) => {
    if (!String(input).includes('/api/tts')) return Promise.resolve(Response.json({ geminiReachable: true }));
    ttsCount++;
    if (ttsCount === 1) return Promise.resolve(new Response(new Blob(['first mock wav'])));
    return new Promise((resolve) => { failSecondTts = resolve; });
  };

  try {
    const service = new SpeechService();
    const speech = service.beginStreaming({ engine: 'gemini' });
    speech.push('First sentence. Second sentence. Third sentence. ');
    speech.finish();
    for (let i = 0; i < 20 && (audioInstances.length === 0 || !failSecondTts); i++) await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(audioInstances.length, 1);
    assert.equal(typeof failSecondTts, 'function');

    audioInstances[0].onplaying?.();
    failSecondTts(Response.json({ quotaLimited: true, failureCode: 'GEMINI_QUOTA' }, { status: 429 }));
    for (let i = 0; i < 8; i++) await new Promise<void>((resolve) => setImmediate(resolve));
    audioInstances[0].onended?.();
    for (let i = 0; i < 8 && browserChunks.length === 0; i++) await new Promise<void>((resolve) => setImmediate(resolve));

    assert.deepEqual(browserChunks, ['Second sentence. Third sentence.']);
    service.stop();
  } finally {
    globalThis.fetch = originalFetch;
    URL.createObjectURL = originalCreateObjectUrl;
    audioService.stopSpeaking = originalStopSpeaking;
    audioService.beginSpeechStream = originalBeginSpeechStream;
  }
});

test('Gemini TTS quota falls back to browser speech with an honest engine notice', async () => {
  globalThis.fetch = async (input) => String(input).includes('/api/health')
    ? Response.json({ geminiReachable: true })
    : Response.json({ quotaLimited: true }, { status: 429 });
  const browserSpeech: string[] = [];
  const engineNotices: Array<{ engine: string; reason?: string }> = [];
  audioService.speak = (text, options) => {
    browserSpeech.push(text);
    options?.onEnd?.();
  };

  const service = new SpeechService();
  await service.speak('Hello LUNA.', {
    engine: 'gemini',
    onEngineUsed: (engine, reason) => engineNotices.push({ engine, reason }),
  });
  for (let i = 0; i < 8 && browserSpeech.length === 0; i++) await new Promise<void>((resolve) => setImmediate(resolve));
  service.stop();

  assert.deepEqual(browserSpeech, ['Hello LUNA.']);
  assert.deepEqual(engineNotices, [{ engine: 'webspeech', reason: 'Gemini project quota is exhausted' }]);
});

test('confirmed Gemini TTS quota is not requested again automatically during the same runtime', async () => {
  let ttsRequests = 0;
  const localSpeech: string[] = [];
  globalThis.fetch = async (input) => {
    const pathname = new URL(String(input), 'http://localhost').pathname;
    if (pathname === '/api/health') return Response.json({ geminiReachable: true });
    if (pathname === '/api/tts') {
      ttsRequests++;
      return Response.json({ failureCode: 'GEMINI_QUOTA', quotaLimited: true }, { status: 429 });
    }
    return Response.json({ error: 'unexpected request' }, { status: 404 });
  };
  const originalBrowserSpeak = audioService.speak;
  audioService.speak = (text, options) => {
    localSpeech.push(text);
    options?.onEnd?.();
  };
  try {
    const service = new SpeechService();
    await service.speak('First reply.', { engine: 'gemini' });
    for (let i = 0; i < 30 && localSpeech.length < 1; i++) await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(ttsRequests, 1, 'one short reply should issue one Gemini speech request');
    assert.equal((service as any).geminiTtsQuotaCooldown, true, 'the provider quota failure should be latched');
    await service.speak('Second reply.', { engine: 'gemini' });
    for (let i = 0; i < 30 && localSpeech.length < 2; i++) await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(ttsRequests, 1);
    assert.deepEqual(localSpeech, ['First reply.', 'Second reply.']);
    service.stop();
  } finally {
    audioService.speak = originalBrowserSpeak;
  }
});

test('auto speech streams ElevenLabs first and skips Gemini when the primary provider succeeds', async () => {
  const originalCreateObjectUrl = URL.createObjectURL;
  const originalStopSpeaking = audioService.stopSpeaking;
  const audioInstances: any[] = [];
  const requestedModels: string[] = [];
  let geminiRequests = 0;
  class FakeAudio {
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onplaying: (() => void) | null = null;
    src = '';
    paused = true;
    constructor(source: string) { this.src = source; audioInstances.push(this); }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  Object.defineProperty(globalThis, 'MediaSource', { configurable: true, value: undefined });
  Object.defineProperty(globalThis, 'Audio', { configurable: true, value: FakeAudio });
  URL.createObjectURL = () => 'blob:eleven-primary';
  audioService.stopSpeaking = () => {};
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('/api/tts/elevenlabs/stream')) {
      requestedModels.push(JSON.parse(String(init?.body)).modelId || 'server-default');
      return new Response(new Blob(['mock MP3 stream']), { headers: { 'Content-Type': 'audio/mpeg' } });
    }
    if (url.includes('/api/tts')) geminiRequests++;
    return Response.json({ error: 'unexpected request' }, { status: 404 });
  };
  const usedEngines: string[] = [];

  try {
    const service = new SpeechService();
    const speech = service.beginStreaming({ onEngineUsed: (engine) => usedEngines.push(engine) });
    speech.push('Hello, LUNA. ');
    speech.finish();
    for (let i = 0; i < 30 && audioInstances.length === 0; i++) await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(requestedModels, ['server-default']);
    assert.equal(geminiRequests, 0);
    assert.equal(audioInstances.length, 1);
    assert.deepEqual(usedEngines, ['elevenlabs']);
    service.stop();
  } finally {
    globalThis.fetch = originalFetch;
    URL.createObjectURL = originalCreateObjectUrl;
    audioService.stopSpeaking = originalStopSpeaking;
  }
});

test('auto speech falls back to Gemini after an ElevenLabs quota response', async () => {
  const originalCreateObjectUrl = URL.createObjectURL;
  const originalStopSpeaking = audioService.stopSpeaking;
  const audioInstances: any[] = [];
  let geminiRequests = 0;
  class FakeAudio {
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onplaying: (() => void) | null = null;
    src = '';
    paused = true;
    constructor(source: string) { this.src = source; audioInstances.push(this); }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  Object.defineProperty(globalThis, 'MediaSource', { configurable: true, value: undefined });
  Object.defineProperty(globalThis, 'Audio', { configurable: true, value: FakeAudio });
  URL.createObjectURL = () => 'blob:gemini-fallback';
  audioService.stopSpeaking = () => {};
  globalThis.fetch = async (input) => {
    if (String(input).includes('/api/tts/elevenlabs/stream')) {
      return Response.json({ failureCode: 'ELEVENLABS_QUOTA' }, { status: 429 });
    }
    if (String(input) === '/api/tts') {
      geminiRequests++;
      return new Response(new Blob(['mock Gemini WAV']));
    }
    return Response.json({ error: 'unexpected request' }, { status: 404 });
  };
  const usedEngines: string[] = [];

  try {
    const service = new SpeechService();
    const speech = service.beginStreaming({ onEngineUsed: (engine) => usedEngines.push(engine) });
    speech.push('Hello, LUNA. ');
    speech.finish();
    for (let i = 0; i < 30 && audioInstances.length === 0; i++) await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(geminiRequests, 1);
    assert.equal(audioInstances.length, 1);
    assert.deepEqual(usedEngines, ['gemini']);
    service.stop();
  } finally {
    globalThis.fetch = originalFetch;
    URL.createObjectURL = originalCreateObjectUrl;
    audioService.stopSpeaking = originalStopSpeaking;
  }
});

test('auto speech falls back to Gemini after an ElevenLabs plan restriction', async () => {
  const originalCreateObjectUrl = URL.createObjectURL;
  const originalStopSpeaking = audioService.stopSpeaking;
  let elevenRequests = 0;
  let geminiRequests = 0;
  const audioInstances: any[] = [];
  class FakeAudio {
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onplaying: (() => void) | null = null;
    src = '';
    paused = true;
    constructor(source: string) { this.src = source; audioInstances.push(this); }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  Object.defineProperty(globalThis, 'MediaSource', { configurable: true, value: undefined });
  Object.defineProperty(globalThis, 'Audio', { configurable: true, value: FakeAudio });
  URL.createObjectURL = () => 'blob:gemini-after-plan-restriction';
  audioService.stopSpeaking = () => {};
  globalThis.fetch = async (input) => {
    if (String(input).includes('/api/tts/elevenlabs/stream')) {
      elevenRequests++;
      return Response.json({ failureCode: 'ELEVENLABS_PLAN_RESTRICTION' }, { status: 403 });
    }
    if (String(input) === '/api/tts') {
      geminiRequests++;
      return new Response(new Blob(['mock Gemini audio']));
    }
    return Response.json({ error: 'unexpected request' }, { status: 404 });
  };
  const engineNotices: Array<{ engine: string; reason?: string }> = [];

  try {
    const service = new SpeechService();
    const speech = service.beginStreaming({ onEngineUsed: (engine, reason) => engineNotices.push({ engine, reason }) });
    speech.push('Hello, LUNA. ');
    speech.finish();
    for (let i = 0; i < 30 && audioInstances.length === 0; i++) await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(elevenRequests, 1);
    assert.equal(geminiRequests, 1);
    assert.equal(audioInstances.length, 1);
    assert.equal(engineNotices[0]?.engine, 'gemini');
    assert.match(engineNotices[0]?.reason || '', /library voice|plan/i);
    service.stop();
  } finally {
    globalThis.fetch = originalFetch;
    URL.createObjectURL = originalCreateObjectUrl;
    audioService.stopSpeaking = originalStopSpeaking;
  }
});

test('auto speech does not repeat a plan-restricted ElevenLabs request until configuration is reset', async () => {
  const originalCreateObjectUrl = URL.createObjectURL;
  const originalStopSpeaking = audioService.stopSpeaking;
  const originalMediaSource = Object.getOwnPropertyDescriptor(globalThis, 'MediaSource');
  const audioInstances: any[] = [];
  let elevenRequests = 0;
  let geminiRequests = 0;
  class FakeAudio {
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onplaying: (() => void) | null = null;
    src = '';
    paused = true;
    constructor(source: string) { this.src = source; audioInstances.push(this); }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  Object.defineProperty(globalThis, 'MediaSource', { configurable: true, value: undefined });
  Object.defineProperty(globalThis, 'Audio', { configurable: true, value: FakeAudio });
  URL.createObjectURL = () => 'blob:voice-cooldown-test';
  audioService.stopSpeaking = () => {};
  globalThis.fetch = async (input) => {
    if (String(input).includes('/api/tts/elevenlabs/stream')) {
      elevenRequests++;
      return elevenRequests === 1
        ? Response.json({ failureCode: 'ELEVENLABS_PLAN_RESTRICTION' }, { status: 403 })
        : new Response(new Blob(['mock ElevenLabs audio']), { headers: { 'Content-Type': 'audio/mpeg' } });
    }
    if (String(input) === '/api/tts') {
      geminiRequests++;
      return new Response(new Blob(['mock Gemini audio']));
    }
    return Response.json({ error: 'unexpected request' }, { status: 404 });
  };

  try {
    const service = new SpeechService();
    const runTurn = async (expectedAudioCount: number) => {
      const stream = service.beginStreaming();
      stream.push('Hello, LUNA. ');
      stream.finish();
      for (let i = 0; i < 60 && audioInstances.length < expectedAudioCount; i++) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      service.stop();
      assert.equal(audioInstances.length, expectedAudioCount);
    };

    await runTurn(1);
    await runTurn(2);
    assert.equal(elevenRequests, 1);
    assert.equal(geminiRequests, 2);

    // Saving corrected credentials or voice settings resets this session latch.
    service.resetProviderCooldowns();
    await runTurn(3);
    assert.equal(elevenRequests, 2);
    assert.equal(geminiRequests, 2);
  } finally {
    globalThis.fetch = originalFetch;
    URL.createObjectURL = originalCreateObjectUrl;
    audioService.stopSpeaking = originalStopSpeaking;
    if (originalMediaSource) Object.defineProperty(globalThis, 'MediaSource', originalMediaSource);
    else Reflect.deleteProperty(globalThis, 'MediaSource');
    if (originalAudio) Object.defineProperty(globalThis, 'Audio', originalAudio);
    else Reflect.deleteProperty(globalThis, 'Audio');
  }
});

test('Kokoro Hindi audio queue groups adjacent sentences and completes playback', async () => {
  const originalStop = audioService.stopSpeaking;
  const originalCreateObjectUrl = URL.createObjectURL;
  const originalRevokeObjectUrl = URL.revokeObjectURL;
  const originalAudio = Object.getOwnPropertyDescriptor(globalThis, 'Audio');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const generated: string[] = [];
  const played: string[] = [];
  const timings = new Map<number, any>();
  let nextUrl = 0;
  class FakeAudio {
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onplaying: (() => void) | null = null;
    oncanplay: (() => void) | null = null;
    src: string;
    paused = true;
    constructor(source?: string) { this.src = source || ''; }
    load() {}
    play() {
      this.paused = false;
      played.push(this.src);
      queueMicrotask(() => {
        this.oncanplay?.();
        this.onplaying?.();
        setTimeout(() => this.onended?.(), 10);
      });
      return Promise.resolve();
    }
    pause() { this.paused = true; }
    removeAttribute(name: string) { if (name === 'src') this.src = ''; }
  }
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      lunaDesktop: {
        kokoro: {
          synthesize: async (text: string) => {
            generated.push(text);
            await new Promise<void>((resolve) => setTimeout(resolve, 4));
            return { audio: new Uint8Array(64), mimeType: 'audio/wav', sampleRate: 24000, durationMs: 500, generationMs: 4 };
          },
          cancelAll: async () => {},
        },
      },
    },
  });
  Object.defineProperty(globalThis, 'Audio', { configurable: true, value: FakeAudio });
  URL.createObjectURL = () => 'blob:kokoro-' + (++nextUrl);
  URL.revokeObjectURL = () => {};
  try {
    const completed = new Promise<void>((resolve, reject) => {
      audioService.speak('पहला वाक्य। दूसरा वाक्य।', {
        kokoroHindi: true,
        offlineOnly: true,
        onSegmentTiming: (timing) => timings.set(timing.segment, timing),
        onEnd: resolve,
        onError: (error) => reject(new Error(error.message)),
      });
    });
    await Promise.race([
      completed,
      new Promise<void>((_resolve, reject) => setTimeout(() => reject(new Error('Kokoro queue did not finish')), 2000)),
    ]);
    assert.equal(generated.length, 1);
    assert.ok(generated[0].startsWith('पहला'));
    assert.ok(generated[0].endsWith('दूसरा वाक्य।'));
    assert.deepEqual(played, ['blob:kokoro-1']);
    assert.equal(timings.get(1).provider, 'kokoro');
    assert.equal(typeof timings.get(1).decodeReadyMs, 'number');
  } finally {
    audioService.stopSpeaking = originalStop;
    URL.createObjectURL = originalCreateObjectUrl;
    URL.revokeObjectURL = originalRevokeObjectUrl;
    if (originalAudio) Object.defineProperty(globalThis, 'Audio', originalAudio);
    else Reflect.deleteProperty(globalThis, 'Audio');
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

function createInayaTestWav(durationMs = 240): Uint8Array {
  const sampleRate = 24000;
  const samples = Math.round(sampleRate * durationMs / 1000);
  const pcmBytes = samples * 2;
  const wav = Buffer.alloc(44 + pcmBytes);
  wav.write('RIFF', 0, 'ascii');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVE', 8, 'ascii');
  wav.write('fmt ', 12, 'ascii');
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36, 'ascii');
  wav.writeUInt32LE(pcmBytes, 40);
  for (let i = 0; i < samples; i++) wav.writeInt16LE(i % 2 ? 1100 : -1100, 44 + i * 2);
  return new Uint8Array(wav);
}

test('Inaya decodes ordered streamed WAV packets and schedules them gaplessly without overlap', async () => {
  const originalStop = audioService.stopSpeaking;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const generated: string[] = [];
  const startTimes: number[] = [];
  const endTimes: number[] = [];
  const timingUpdates: any[] = [];
  let sourcesActive = 0;
  let maxScheduledSources = 0;
  let finishedAudioBuffers = 0;
  class FakeSource {
    buffer: any;
    onended: (() => void) | null = null;
    connect() {}
    disconnect() {}
    start(when = 0) {
      const end = when + this.buffer.duration;
      startTimes.push(when);
      endTimes.push(end);
      sourcesActive++;
      maxScheduledSources = Math.max(maxScheduledSources, sourcesActive);
      setTimeout(() => {
        sourcesActive--;
        context.currentTime = Math.max(context.currentTime, end);
        this.onended?.();
      }, 5);
    }
    stop() { sourcesActive = Math.max(0, sourcesActive - 1); }
  }
  const context = {
    state: 'running',
    currentTime: 0,
    destination: {},
    resume: async () => {},
    createBuffer: (_channels: number, length: number, sampleRate: number) => {
      const pcm = new Float32Array(length);
      return { duration: length / sampleRate, getChannelData: () => pcm };
    },
    createBufferSource: () => new FakeSource(),
  };
  class FakeAudioContext { constructor() { return context as any; } }
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      AudioContext: FakeAudioContext,
      lunaDesktop: {
        indus: {
          synthesize: async (text: string, onChunk: (chunk: any) => void) => {
            generated.push(text);
            onChunk({ index: 0, audio: createInayaTestWav(), durationMs: 240, mimeType: 'audio/wav' });
            onChunk({ index: 1, audio: createInayaTestWav(), durationMs: 240, mimeType: 'audio/wav' });
            return { chunkCount: 2, sampleRate: 24000, firstAudioMs: 100, synthesisMs: 200, durationMs: 480, mimeType: 'audio/wav' };
          },
          cancelAll: async () => {},
        },
      },
    },
  });
  try {
    const completed = new Promise<void>((resolve, reject) => {
      audioService.speak('नमस्ते। आज मेरा पूरा दिन busy था।', {
        kokoroHindi: true,
        localHindiEngine: 'indus-inaya',
        offlineOnly: true,
        onEnd: resolve,
        onError: (error) => reject(new Error(error.message)),
        onStart: () => { finishedAudioBuffers++; },
        onSegmentTiming: (timing) => timingUpdates.push(timing),
      });
    });
    await Promise.race([
      completed,
      new Promise<void>((_resolve, reject) => setTimeout(() => reject(new Error('Inaya queue did not finish')), 2000)),
    ]);
    assert.deepEqual(generated, ['नमस्ते। आज मेरा पूरा दिन busy था।']);
    assert.equal(finishedAudioBuffers, 1);
    assert.equal(startTimes.length, 2);
    assert.equal(maxScheduledSources, 2);
    assert.ok(Math.abs(startTimes[1] - endTimes[0]) < 0.00001, 'second PCM chunk starts at the first chunk’s scheduled end');
    assert.ok(timingUpdates.some((timing) => timing.interChunkGapCount === 0 && timing.maxInterChunkGapMs === 0), 'gapless output records an explicit zero-gap baseline');
  } finally {
    audioService.stopSpeaking();
    (audioService as any).indusPlaybackContext = null;
    audioService.stopSpeaking = originalStop;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('stopping Inaya immediately stops scheduled buffers and cancels its worker request', async () => {
  const originalStop = audioService.stopSpeaking;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  let stoppedSources = 0;
  let cancelledRequests = 0;
  const resolveSynthesis: { current?: (result: any) => void } = {};
  class FakeSource {
    buffer: any;
    onended: (() => void) | null = null;
    connect() {}
    disconnect() {}
    start() {}
    stop() { stoppedSources++; }
  }
  const context = {
    state: 'running',
    currentTime: 0,
    destination: {},
    resume: async () => {},
    createBuffer: (_channels: number, length: number, sampleRate: number) => ({
      duration: length / sampleRate,
      getChannelData: () => new Float32Array(length),
    }),
    createBufferSource: () => new FakeSource(),
  };
  class FakeAudioContext { constructor() { return context as any; } }
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      AudioContext: FakeAudioContext,
      lunaDesktop: {
        indus: {
          synthesize: (_text: string, onChunk: (chunk: any) => void) => {
            onChunk({ index: 0, audio: createInayaTestWav(), durationMs: 240, mimeType: 'audio/wav' });
            return new Promise((resolve) => { resolveSynthesis.current = resolve; });
          },
          cancelAll: async () => { cancelledRequests++; },
        },
      },
    },
  });
  try {
    audioService.speak('नमस्ते लूना।', {
      kokoroHindi: true,
      localHindiEngine: 'indus-inaya',
      offlineOnly: true,
    });
    audioService.stopSpeaking();
    assert.equal(stoppedSources, 1);
    assert.equal(cancelledRequests, 1);
    resolveSynthesis.current?.({ chunkCount: 1, sampleRate: 24000, firstAudioMs: 80, synthesisMs: 100, durationMs: 240, mimeType: 'audio/wav' });
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    audioService.stopSpeaking = originalStop;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('desktop Auto routes Hindi through Kokoro and keeps the configured voice selection', async () => {
  const originalStop = audioService.stopSpeaking;
  const originalSpeak = audioService.speak;
  const notices: string[] = [];
  const calls: any[] = [];
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: { search: '?localHindi=kokoro' },
      addEventListener: () => {},
      lunaDesktop: { kokoro: {} },
    },
  });
  audioService.stopSpeaking = () => {};
  audioService.speak = ((text: string, options?: any) => {
    calls.push({ text, options });
    queueMicrotask(() => { options?.onStart?.(); options?.onEnd?.(); });
  }) as typeof audioService.speak;
  try {
    const service = new SpeechService();
    await new Promise<void>((resolve) => {
      void service.speak('नमस्ते, आज का दिन कैसा रहा?', {
        engine: 'auto',
        kokoroVoice: 'hf_beta',
        onEngineUsed: (engine) => notices.push(engine),
        onEnd: resolve,
      });
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].options.kokoroHindi, true);
    assert.equal(calls[0].options.kokoroVoice, 'hf_beta');
    assert.ok(notices.includes('kokoro'));
  } finally {
    audioService.stopSpeaking = originalStop;
    audioService.speak = originalSpeak;
  }
});

test('desktop Auto routes Hindi and mixed phrases through the selected Inaya engine', async () => {
  const originalStop = audioService.stopSpeaking;
  const originalSpeak = audioService.speak;
  const notices: string[] = [];
  const calls: any[] = [];
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: { search: '?localHindi=both' },
      addEventListener: () => {},
      lunaDesktop: { kokoro: {}, indus: {} },
    },
  });
  audioService.stopSpeaking = () => {};
  audioService.speak = ((text: string, options?: any) => {
    calls.push({ text, options });
    queueMicrotask(() => { options?.onStart?.(); options?.onEnd?.(); });
  }) as typeof audioService.speak;
  try {
    const service = new SpeechService();
    await new Promise<void>((resolve) => {
      void service.speak('आज मेरा दिन busy था।', {
        engine: 'auto',
        localHindiEngine: 'indus-inaya',
        onEngineUsed: (engine) => notices.push(engine),
        onEnd: resolve,
      });
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].options.kokoroHindi, true);
    assert.equal(calls[0].options.localHindiEngine, 'indus-inaya');
    assert.ok(notices.includes('indus'));
  } finally {
    audioService.stopSpeaking = originalStop;
    audioService.speak = originalSpeak;
  }
});

test('desktop streamed Auto queues a complete Hindi sentence to the local voice as text arrives', async () => {
  const originalStop = audioService.stopSpeaking;
  const originalBegin = audioService.beginSpeechStream;
  const pushed: string[] = [];
  const notices: string[] = [];
  let localOptions: any;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: { search: '?localHindi=kokoro' },
      addEventListener: () => {},
      lunaDesktop: { kokoro: {} },
    },
  });
  audioService.stopSpeaking = () => {};
  audioService.beginSpeechStream = ((options?: any) => {
    localOptions = options;
    return {
      push: (text: string) => pushed.push(text),
      finish: () => options?.onEnd?.(),
      cancel: () => {},
    };
  }) as typeof audioService.beginSpeechStream;
  try {
    const service = new SpeechService();
    const stream = service.beginStreaming({ engine: 'auto', kokoroVoice: 'hf_beta', onEngineUsed: (engine) => notices.push(engine) });
    await new Promise<void>((resolve) => setImmediate(resolve));
    stream.push('नमस्ते, आज का दिन कैसा रहा। ');
    assert.deepEqual(pushed, ['नमस्ते, आज का दिन कैसा रहा।']);
    assert.equal(localOptions.kokoroHindi, true);
    assert.equal(localOptions.kokoroVoice, 'hf_beta');
    assert.ok(notices.includes('kokoro'));
    stream.finish();
    service.stop();
  } finally {
    audioService.stopSpeaking = originalStop;
    audioService.beginSpeechStream = originalBegin;
  }
});

test('confirmed ElevenLabs account quota is not requested again automatically during the same runtime', async () => {
  let elevenRequests = 0;
  const localSpeech: string[] = [];
  globalThis.fetch = async (input) => {
    if (String(input).includes('/api/tts/elevenlabs/stream')) {
      elevenRequests++;
      return Response.json({ failureCode: 'ELEVENLABS_QUOTA' }, { status: 429 });
    }
    return Response.json({ error: 'unexpected request' }, { status: 404 });
  };
  const originalBrowserSpeak = audioService.speak;
  audioService.speak = (text, options) => {
    localSpeech.push(text);
    options?.onEnd?.();
  };
  try {
    const service = new SpeechService();
    await service.speak('First reply.', { engine: 'elevenlabs' });
    for (let i = 0; i < 30 && localSpeech.length < 1; i++) await new Promise<void>((resolve) => setImmediate(resolve));
    await service.speak('Second reply.', { engine: 'elevenlabs' });
    for (let i = 0; i < 30 && localSpeech.length < 2; i++) await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(elevenRequests, 1);
    assert.deepEqual(localSpeech, ['First reply.', 'Second reply.']);
    service.stop();
  } finally {
    audioService.speak = originalBrowserSpeak;
  }
});

test('strict ElevenLabs voice preview reports the safe provider error category', async () => {
  let geminiRequests = 0;
  const failures: string[] = [];
  globalThis.fetch = async (input) => {
    if (String(input).includes('/api/tts/elevenlabs/stream')) {
      return Response.json({ failureCode: 'ELEVENLABS_QUOTA', error: 'safe message' }, { status: 429 });
    }
    if (String(input) === '/api/tts') geminiRequests++;
    return Response.json({ error: 'unexpected request' }, { status: 404 });
  };
  const service = new SpeechService();
  await service.speak('Hello LUNA.', {
    engine: 'elevenlabs',
    strictProvider: true,
    onError: (info) => failures.push(info.message),
  });
  for (let i = 0; i < 8 && !failures.length; i++) await new Promise<void>((resolve) => setImmediate(resolve));
  service.stop();
  assert.equal(geminiRequests, 0);
  assert.match(failures[0] || '', /ElevenLabs account or project quota is exhausted/i);
  assert.doesNotMatch(failures[0] || '', /api.?key|secret|token/i);
});

test('ElevenLabs MediaSource attaches before waiting and keeps one TTS stream active until drained', async () => {
  const originalCreateObjectUrl = URL.createObjectURL;
  const originalRevokeObjectUrl = URL.revokeObjectURL;
  const originalStopSpeaking = audioService.stopSpeaking;
  const audioInstances: any[] = [];
  const mediaByUrl = new Map<string, any>();
  let closeFirstStream!: () => void;
  let requestCount = 0;
  let activeResponses = 0;
  let maxActiveResponses = 0;
  let firstAudioAppended = false;

  class FakeSourceBuffer {
    updating = false;
    private handlers = new Map<string, Set<(...args: any[]) => void>>();
    addEventListener(type: string, handler: (...args: any[]) => void) {
      const listeners = this.handlers.get(type) || new Set();
      listeners.add(handler);
      this.handlers.set(type, listeners);
    }
    removeEventListener(type: string, handler: (...args: any[]) => void) { this.handlers.get(type)?.delete(handler); }
    appendBuffer(_buffer: ArrayBuffer) {
      this.updating = true;
      queueMicrotask(() => {
        this.updating = false;
        firstAudioAppended = true;
        for (const handler of [...(this.handlers.get('updateend') || [])]) handler();
      });
    }
  }
  class FakeMediaSource {
    static isTypeSupported(type: string) { return type === 'audio/mpeg'; }
    readyState: 'closed' | 'open' | 'ended' = 'closed';
    private handlers = new Map<string, Set<(...args: any[]) => void>>();
    addEventListener(type: string, handler: (...args: any[]) => void) {
      const listeners = this.handlers.get(type) || new Set();
      listeners.add(handler);
      this.handlers.set(type, listeners);
    }
    removeEventListener(type: string, handler: (...args: any[]) => void) { this.handlers.get(type)?.delete(handler); }
    addSourceBuffer() { return new FakeSourceBuffer() as any; }
    endOfStream() { this.readyState = 'ended'; }
    open() {
      this.readyState = 'open';
      for (const handler of [...(this.handlers.get('sourceopen') || [])]) handler();
    }
  }
  class FakeAudio {
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onplaying: (() => void) | null = null;
    src = '';
    preload = '';
    readyState = 3;
    paused = true;
    constructor() { audioInstances.push(this); }
    load() {
      const media = mediaByUrl.get(this.src);
      if (media?.readyState === 'closed') media.open();
    }
    play() {
      this.paused = false;
      queueMicrotask(() => this.onplaying?.());
      return Promise.resolve();
    }
    pause() { this.paused = true; }
    removeAttribute(name: string) { if (name === 'src') this.src = ''; }
  }
  Object.defineProperty(globalThis, 'MediaSource', { configurable: true, value: FakeMediaSource });
  Object.defineProperty(globalThis, 'Audio', { configurable: true, value: FakeAudio });
  URL.createObjectURL = (value: any) => {
    const url = `blob:mse-${mediaByUrl.size + 1}`;
    if (value instanceof FakeMediaSource) mediaByUrl.set(url, value);
    return url;
  };
  URL.revokeObjectURL = () => {};
  audioService.stopSpeaking = () => {};
  globalThis.fetch = async (input) => {
    if (!String(input).includes('/api/tts/elevenlabs/stream')) return Response.json({ ok: true });
    requestCount++;
    activeResponses++;
    maxActiveResponses = Math.max(maxActiveResponses, activeResponses);
    if (requestCount === 1) {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array([1, 2, 3]));
          closeFirstStream = () => { activeResponses--; controller.close(); };
        },
      });
      return new Response(body, { headers: { 'Content-Type': 'audio/mpeg' } });
    }
    activeResponses--;
    return new Response(new Blob(['next audio']), { headers: { 'Content-Type': 'audio/mpeg' } });
  };

  try {
    const service = new SpeechService();
    const speech = service.beginStreaming();
    speech.push('First sentence. Second sentence. Third sentence. ');
    speech.finish();
    for (let i = 0; i < 60 && (!firstAudioAppended || !audioInstances.some((audio) => !audio.paused)); i++) {
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    assert.ok(firstAudioAppended, 'the streamed audio chunk should be appended');
    assert.ok(audioInstances.some((audio) => !audio.paused), 'playback should begin before the response body closes');
    assert.equal(requestCount, 1, 'the next TTS request must wait until the current response is drained');
    assert.equal(maxActiveResponses, 1);

    closeFirstStream();
    for (let i = 0; i < 60 && requestCount < 2; i++) await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(requestCount, 2, 'the next batch should start after the first stream ends');
    assert.equal(maxActiveResponses, 1);
    service.stop();
  } finally {
    globalThis.fetch = originalFetch;
    audioService.stopSpeaking = originalStopSpeaking;
    URL.createObjectURL = originalCreateObjectUrl;
    URL.revokeObjectURL = originalRevokeObjectUrl;
    if (originalMediaSource) Object.defineProperty(globalThis, 'MediaSource', originalMediaSource);
    else Reflect.deleteProperty(globalThis, 'MediaSource');
    if (originalAudio) Object.defineProperty(globalThis, 'Audio', originalAudio);
    else Reflect.deleteProperty(globalThis, 'Audio');
  }
});

test('offline speech never substitutes an unrelated language and reports missing Hindi voice', async () => {
  const originalSynth = (audioService as any).synth;
  const originalSpeechSynthesisUtterance = Object.getOwnPropertyDescriptor(globalThis, 'SpeechSynthesisUtterance');
  const originalStopSpeaking = audioService.stopSpeaking;
  const englishVoice = { name: 'Windows English', lang: 'en-US', voiceURI: 'local-en', localService: true };
  const spoken: any[] = [];
  class FakeUtterance {
    text: string;
    voice: any = null;
    lang = '';
    rate = 1;
    pitch = 1;
    onstart: (() => void) | null = null;
    onend: (() => void) | null = null;
    onerror: ((error: any) => void) | null = null;
    constructor(text: string) { this.text = text; }
  }
  (audioService as any).synth = {
    getVoices: () => [englishVoice],
    cancel: () => {},
    speak: (utterance: FakeUtterance) => {
      spoken.push(utterance);
      queueMicrotask(() => { utterance.onstart?.(); utterance.onend?.(); });
    },
  };
  Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', { configurable: true, value: FakeUtterance });
  audioService.stopSpeaking = () => {};

  try {
    const service = new SpeechService();
    const failures: string[] = [];
    await new Promise<void>((resolve) => {
      void service.speak('नमस्ते Meeting।', {
        engine: 'offline',
        onError: (info) => failures.push(info.message),
        onEnd: resolve,
      });
    });
    assert.equal(spoken.length, 1, 'the English token may use an English voice while Hindi is skipped without a Hindi voice');
    assert.equal(spoken[0].text, 'Meeting');
    assert.equal(spoken[0].voice, englishVoice);
    assert.match(failures[0] || '', /offline Hindi voice/i);

    await new Promise<void>((resolve) => {
      void service.speak('Hello, LUNA.', { engine: 'offline', onEnd: resolve });
    });
    assert.equal(spoken.length, 2, 'the installed matching English voice remains usable');
    assert.equal(spoken[1].voice, englishVoice);
  } finally {
    audioService.stopSpeaking = originalStopSpeaking;
    (audioService as any).synth = originalSynth;
    if (originalSpeechSynthesisUtterance) Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', originalSpeechSynthesisUtterance);
    else Reflect.deleteProperty(globalThis, 'SpeechSynthesisUtterance');
  }
});

test('streamed local fallback reports a missing language voice instead of silent completion', async () => {
  const originalStop = audioService.stopSpeaking;
  const errors: string[] = [];
  let completed = false;
  audioService.stopSpeaking = () => {};
  audioService.beginSpeechStream = ((options?: any) => ({
    push: () => {},
    finish: () => {
      options?.onError?.({ failedChunks: 1, totalChunks: 1, message: 'No compatible offline Hindi voice is available.' });
      options?.onEnd?.();
    },
    cancel: () => {},
  })) as typeof audioService.beginSpeechStream;

  try {
    const service = new SpeechService();
    const stream = service.beginStreaming({
      engine: 'offline',
      fallbackEngine: 'offline',
      onError: (info) => errors.push(info.message),
      onEnd: () => { completed = true; },
    });
    stream.push('नमस्ते।');
    stream.finish();

    for (let attempt = 0; attempt < 10 && !completed; attempt++) await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(completed, true);
    assert.deepEqual(errors, ['No compatible offline Hindi voice is available.']);
  } finally {
    audioService.stopSpeaking = originalStop;
    audioService.beginSpeechStream = originalBrowserBeginSpeechStream;
  }
});

test('browser voice selection prefers Kalpana for Hindi and ignores a mismatched preferred voice', () => {
  const voices = [
    { name: 'Microsoft David - English (United States)', lang: 'en-US', voiceURI: 'en-david', localService: true },
    { name: 'Microsoft Zira - English (United States)', lang: 'en-US', voiceURI: 'en-zira', localService: true },
    { name: 'Microsoft Hemant - Hindi (India)', lang: 'hi-IN', voiceURI: 'hi-hemant', localService: true },
    { name: 'Microsoft Kalpana - Hindi (India)', lang: 'hi-IN', voiceURI: 'hi-kalpana', localService: true },
  ] as SpeechSynthesisVoice[];

  assert.equal(selectSpeechSynthesisVoice(voices, 'hi', 'en-zira', true), voices[3]);
  assert.equal(selectSpeechSynthesisVoice(voices, 'hi', 'hi-hemant', true), voices[2]);
  assert.equal(selectSpeechSynthesisVoice(voices, 'en', 'hi-kalpana', true), voices[1]);
  assert.equal(selectSpeechSynthesisVoice(voices.filter((voice) => voice.lang.startsWith('en')), 'hi', '', false), null);
});

test('offline speech segments Hindi, English and romanized Hinglish without mixing voice locales', () => {
  assert.deepEqual(splitSpeechTextByLanguage('नमस्ते! Hello there. Aaj tum kaise ho? I am doing well.'), [
    { text: 'नमस्ते!', language: 'hi' },
    { text: 'Hello there.', language: 'en' },
    { text: 'आज तुम कैसे हो?', language: 'hi' },
    { text: 'I am doing well.', language: 'en' },
  ]);
  const voices = [
    { name: 'Microsoft David', lang: 'en-US', voiceURI: 'en-david', localService: true },
    { name: 'Microsoft Zira', lang: 'en-US', voiceURI: 'en-zira', localService: true },
    { name: 'Microsoft Hemant', lang: 'hi-IN', voiceURI: 'hi-hemant', localService: true },
    { name: 'Microsoft Kalpana', lang: 'hi-IN', voiceURI: 'hi-kalpana', localService: true },
  ] as SpeechSynthesisVoice[];
  assert.deepEqual(getSpeechSynthesisVoiceCandidates(voices, 'hi', '', true).map((voice) => voice.voiceURI), ['hi-kalpana', 'hi-hemant']);
  assert.deepEqual(getSpeechSynthesisVoiceCandidates(voices, 'en', '', true).map((voice) => voice.voiceURI), ['en-zira', 'en-david']);
  assert.ok(speechSynthesisWatchdogTimeoutMs(10) >= 30_000);
  assert.ok(speechSynthesisWatchdogTimeoutMs(1_000) <= 180_000);
});

test('offline speech waits for late Windows voices and retries a failed Hindi voice with another Hindi voice', async () => {
  const originalSynth = (audioService as any).synth;
  const originalStop = audioService.stopSpeaking;
  const originalUtterance = Object.getOwnPropertyDescriptor(globalThis, 'SpeechSynthesisUtterance');
  const attempts: string[] = [];
  let voices: SpeechSynthesisVoice[] = [];
  const listeners = new Set<() => void>();
  class FakeUtterance {
    text: string;
    voice: SpeechSynthesisVoice | null = null;
    lang = '';
    pitch = 1;
    rate = 1;
    onstart: (() => void) | null = null;
    onend: (() => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;
    constructor(text: string) { this.text = text; }
  }
  const fakeSynth = {
    getVoices: () => voices,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    cancel: () => {},
    speak: (utterance: FakeUtterance) => {
      const voiceUri = utterance.voice?.voiceURI || '';
      attempts.push(voiceUri);
      setTimeout(() => {
        if (voiceUri === 'hi-kalpana') utterance.onerror?.({ error: 'voice-unavailable' });
        else {
          utterance.onstart?.();
          utterance.onend?.();
        }
      }, 0);
    },
  };
  Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', { configurable: true, value: FakeUtterance });
  (audioService as any).synth = fakeSynth;
  audioService.stopSpeaking = () => {};

  try {
    const completed = new Promise<void>((resolve, reject) => {
      audioService.speak('नमस्ते।', {
        offlineOnly: true,
        onEnd: resolve,
        onError: (error) => reject(error),
      });
    });
    setTimeout(() => {
      voices = [
        { name: 'Microsoft Hemant', lang: 'hi-IN', voiceURI: 'hi-hemant', localService: true },
        { name: 'Microsoft Kalpana', lang: 'hi-IN', voiceURI: 'hi-kalpana', localService: true },
      ] as SpeechSynthesisVoice[];
      listeners.forEach((listener) => listener());
    }, 10);
    await completed;
    assert.deepEqual(attempts, ['hi-kalpana', 'hi-hemant']);
  } finally {
    audioService.stopSpeaking = originalStop;
    audioService.stopSpeaking();
    (audioService as any).synth = originalSynth;
    if (originalUtterance) Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', originalUtterance);
    else Reflect.deleteProperty(globalThis, 'SpeechSynthesisUtterance');
  }
});

test('TTS segment diagnostics measure decode and the gap between ordered audio clips without text', async () => {
  const originalCreateObjectUrl = URL.createObjectURL;
  const originalStopSpeaking = audioService.stopSpeaking;
  const audioInstances: any[] = [];
  const timingBySegment = new Map<number, any>();
  let nextUrl = 0;
  class FakeAudio {
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onplaying: (() => void) | null = null;
    src = '';
    preload = '';
    readyState = 3;
    paused = true;
    playCount = 0;
    constructor(source?: string) { if (source) this.src = source; audioInstances.push(this); }
    load() {}
    play() {
      this.paused = false;
      this.playCount++;
      queueMicrotask(() => this.onplaying?.());
      return Promise.resolve();
    }
    pause() { this.paused = true; }
    removeAttribute(name: string) { if (name === 'src') this.src = ''; }
  }
  Object.defineProperty(globalThis, 'MediaSource', { configurable: true, value: undefined });
  Object.defineProperty(globalThis, 'Audio', { configurable: true, value: FakeAudio });
  URL.createObjectURL = () => `blob:timing-${++nextUrl}`;
  audioService.stopSpeaking = () => {};
  globalThis.fetch = async (input) => String(input).includes('/api/tts/elevenlabs/stream')
    ? new Response(new Blob(['mock audio']), { headers: { 'Content-Type': 'audio/mpeg' } })
    : Response.json({ ok: true });

  try {
    const service = new SpeechService();
    const speech = service.beginStreaming({
      onSegmentTiming: (timing) => timingBySegment.set(timing.segment, timing),
    });
    speech.push('First sentence. Second sentence. ');
    speech.finish();
    for (let i = 0; i < 60 && (!audioInstances.some((audio) => audio.playCount > 0) || audioInstances.length < 2); i++) {
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    const first = audioInstances.find((audio) => audio.playCount > 0);
    assert.ok(first, 'first audio segment should begin');
    first.onended?.();
    for (let i = 0; i < 30 && !audioInstances.some((audio) => audio !== first && audio.playCount > 0); i++) {
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    }
    const second = audioInstances.find((audio) => audio !== first && audio.playCount > 0);
    assert.ok(second, 'second audio segment should play after the first');

    const secondTiming = timingBySegment.get(2);
    assert.equal(secondTiming.provider, 'elevenlabs');
    assert.equal(typeof secondTiming.decodeReadyMs, 'number');
    assert.equal(typeof secondTiming.playbackStartedMs, 'number');
    assert.ok(secondTiming.interSegmentGapMs >= 35 && secondTiming.interSegmentGapMs < 200, `observed gap ${secondTiming.interSegmentGapMs}ms`);
    assert.equal('text' in secondTiming, false, 'diagnostic state must not retain or expose spoken text');
    service.stop();
  } finally {
    globalThis.fetch = originalFetch;
    audioService.stopSpeaking = originalStopSpeaking;
    URL.createObjectURL = originalCreateObjectUrl;
    if (originalMediaSource) Object.defineProperty(globalThis, 'MediaSource', originalMediaSource);
    else Reflect.deleteProperty(globalThis, 'MediaSource');
    if (originalAudio) Object.defineProperty(globalThis, 'Audio', originalAudio);
    else Reflect.deleteProperty(globalThis, 'Audio');
  }
});
