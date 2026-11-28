import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import { createServer, request as httpRequest, type Server } from 'node:http';

// Exercise the real Express and Google SDK adapters while replacing Google's
// network responses with deterministic fixtures. No live API key or quota used.
const previousGeminiKey = process.env.GEMINI_API_KEY;
const previousApiKey = process.env.API_KEY;
const previousModelTimeout = process.env.LUNA_CHAT_MODEL_TIMEOUT_MS;
const previousHandoffToken = process.env.LUNA_BACKEND_HANDOFF_TOKEN;
const previousTrustedOrigin = process.env.LUNA_BACKEND_TRUSTED_ORIGIN;
const previousElevenLabsKey = process.env.ELEVENLABS_API_KEY;
const previousElevenLabsVoiceId = process.env.ELEVENLABS_VOICE_ID;
const previousElevenLabsModel = process.env.ELEVENLABS_MODEL;
const previousCredentialState = globalThis.__LUNA_CREDENTIALS__;
process.env.GEMINI_API_KEY = 'luna-test-only-key';
process.env.API_KEY = '';
process.env.LUNA_BACKEND_HANDOFF_TOKEN = '';
process.env.LUNA_BACKEND_TRUSTED_ORIGIN = '';
process.env.LUNA_CHAT_MODEL_TIMEOUT_MS = '50';
process.env.ELEVENLABS_API_KEY = 'eleven-test-only-key';
process.env.ELEVENLABS_VOICE_ID = 'voice-test-id';
process.env.ELEVENLABS_MODEL = 'eleven_v4_turbo';
const originalFetch = globalThis.fetch;
let generatedRequest: any;
let streamRequest: any;
let generationMode: 'complete' | 'max-tokens' | 'first-model-unavailable' | 'first-model-times-out' | 'quota' = 'complete';
let streamMode: 'complete' | 'break-after-first-chunk' | 'quota-before-output' = 'complete';
let catalogRequests = 0;
let modelCatalogMode: 'available' | 'unavailable' = 'unavailable';
let ttsMode: 'success' | 'quota' = 'success';
let transcriptionMode: 'success' | 'quota' = 'success';
let ttsRequest: any;
let elevenLabsRequest: any;
let elevenLabsMode: 'success' | 'quota' | 'unauthorized' | 'bad-request-auth' | 'paid-plan' | 'system-busy-once' = 'success';
let transcriptionRequest: any;
let transcriptionModel = '';
let generatedModels: string[] = [];
let elevenLabsRequestCount = 0;
let keyRotationMode: 'normal' | 'first-key-invalid' = 'normal';
let keyRotationRequestCount = 0;
let geminiGenerationRequestCount = 0;

function mockWavAudio(): Buffer {
  const pcm = Buffer.alloc(512, 12);
  const wav = Buffer.alloc(44 + pcm.length);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + pcm.length, 4);
  wav.write('WAVE', 8);
  wav.write('fmt ', 12);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(24000, 24);
  wav.writeUInt32LE(48000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(pcm.length, 40);
  pcm.copy(wav, 44);
  return wav;
}

globalThis.fetch = async (input, init) => {
  const url = new URL(String(input));
  if (url.hostname === 'api.elevenlabs.io' && url.pathname.includes('/v1/text-to-speech/')) {
    elevenLabsRequestCount++;
    elevenLabsRequest = { url: url.toString(), headers: init?.headers, body: JSON.parse(String(init?.body || '{}')) };
    if (elevenLabsMode === 'quota') return Response.json({ detail: { status: 'quota_exceeded', message: 'secret provider detail' } }, { status: 429 });
    if (elevenLabsMode === 'unauthorized') return Response.json({ detail: { status: 'invalid_api_key', message: 'secret provider detail' } }, { status: 401 });
    if (elevenLabsMode === 'bad-request-auth') return Response.json({ detail: { status: 'invalid_api_key', message: 'secret provider detail' } }, { status: 400 });
    if (elevenLabsMode === 'paid-plan') return Response.json({ detail: { type: 'payment_required', code: 'paid_plan_required', status: 'payment_required', message: 'Free users cannot use library voices via the API.' } }, { status: 402 });
    if (elevenLabsMode === 'system-busy-once' && elevenLabsRequestCount === 1) return Response.json({ detail: { status: 'system_busy', message: 'temporary provider overload' } }, { status: 429 });
    return new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('mock-eleven-audio-1'));
        controller.enqueue(new TextEncoder().encode('mock-eleven-audio-2'));
        controller.close();
      },
    }), { headers: { 'Content-Type': 'audio/mpeg' } });
  }
  if (url.pathname.endsWith('/v1beta/models')) {
    catalogRequests++;
    if (modelCatalogMode === 'unavailable') return Response.json({ error: 'temporary test failure' }, { status: 503 });
    return Response.json({
      models: [
        { name: 'models/gemini-3-flash-preview', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-flash-latest', supportedGenerationMethods: ['generateContent'] },
      ],
    });
  }
  if (url.pathname.includes(':generateContent')) {
    geminiGenerationRequestCount++;
    const requestedModel = url.pathname.split('/models/')[1]?.split(':')[0] || '';
    if (keyRotationMode === 'first-key-invalid' && ++keyRotationRequestCount === 1) {
      return Response.json({ error: { message: 'API key not valid: test provider fixture' } }, { status: 401 });
    }
    const providerRequest = JSON.parse(String(init?.body || '{}'));
    const inlineAudio = providerRequest.contents?.some((turn: any) =>
      turn.parts?.some((part: any) => Boolean(part.inlineData))
    );
    if (inlineAudio) {
      transcriptionRequest = providerRequest;
      transcriptionModel = url.pathname.split('/models/')[1]?.split(':')[0] || '';
      if (transcriptionMode === 'quota') {
        return Response.json({ error: { message: 'quota error containing luna-test-only-key' } }, { status: 429 });
      }
      return Response.json({
        candidates: [{
          finishReason: 'STOP',
          content: { role: 'model', parts: [{ text: 'नमस्ते, LUNA.' }] },
        }],
      });
    }
    generatedModels.push(requestedModel);
    if (generationMode === 'quota') {
      return Response.json({ error: { message: 'quota error containing luna-test-only-key' } }, { status: 429 });
    }
    if (generationMode === 'first-model-times-out' && requestedModel === 'gemini-3-flash-preview') {
      return new Promise((_resolve, reject) => {
        const abort = () => reject(new DOMException('Mock request timed out', 'AbortError'));
        if (init?.signal?.aborted) abort();
        else init?.signal?.addEventListener('abort', abort, { once: true });
      });
    }
    if (generationMode === 'first-model-unavailable' && requestedModel === 'gemini-3-flash-preview') {
      return Response.json({ error: { message: 'mock overloaded' } }, { status: 503 });
    }
    generatedRequest = JSON.parse(String(init?.body || '{}'));
    return Response.json({
      candidates: [{
        finishReason: generationMode === 'max-tokens' ? 'MAX_TOKENS' : 'STOP',
        content: { role: 'model', parts: [{ text: generationMode === 'max-tokens' ? 'अधूरा जवाब' : 'नमस्ते Aarav, सब ठीक है।' }] },
      }],
    });
  }
  if (url.pathname.includes(':streamGenerateContent')) {
    streamRequest = JSON.parse(String(init?.body || '{}'));
    if (streamMode === 'quota-before-output') {
      return Response.json({ error: { message: 'quota error containing luna-test-only-key' } }, { status: 429 });
    }
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"candidates":[{"content":{"parts":[{"text":"Mock stream"}]}}]}\n\n'));
        if (streamMode === 'break-after-first-chunk') {
          setTimeout(() => controller.error(new Error('mock connection dropped')), 15);
        }
        else {
          controller.enqueue(encoder.encode('data: {"candidates":[{"finishReason":"STOP"}]}\n\n'));
          controller.close();
        }
      },
    });
    return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
  }
  if (url.pathname.endsWith('/v1beta/interactions')) {
    ttsRequest = JSON.parse(String(init?.body || '{}'));
    if (ttsMode === 'quota') {
      return Response.json({ error: { message: 'quota error containing luna-test-only-key' } }, { status: 429 });
    }
    return Response.json({
      status: 'completed',
      steps: [{
        type: 'model_output',
        content: [{ type: 'audio', mime_type: 'audio/wav', data: mockWavAudio().toString('base64') }],
      }],
    });
  }
  return new Response('Unexpected mocked request', { status: 404 });
};

const { apiApp } = await import('../server/api');
const server: Server = createServer(apiApp);
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
if (!address || typeof address === 'string') throw new Error('Test server did not bind to a port');
const baseUrl = `http://127.0.0.1:${address.port}`;

function request(path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; body: any }>((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = httpRequest(
      `${baseUrl}${path}`,
      {
        method,
        headers: {
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload).toString() } : {}),
          ...headers,
        },
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (part) => (raw += part));
        res.on('end', () => {
          let parsed: any = raw;
          try { parsed = JSON.parse(raw); } catch {}
          resolve({ status: res.statusCode || 0, body: parsed });
        });
      },
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

afterEach(() => {
  globalThis.__LUNA_CREDENTIALS__ = previousCredentialState;
  process.env.GEMINI_API_KEY = 'luna-test-only-key';
  process.env.API_KEY = '';
  process.env.LUNA_BACKEND_HANDOFF_TOKEN = '';
  process.env.LUNA_BACKEND_TRUSTED_ORIGIN = '';
  keyRotationMode = 'normal';
  keyRotationRequestCount = 0;
  geminiGenerationRequestCount = 0;
});

after(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  globalThis.fetch = originalFetch;
  if (previousGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = previousGeminiKey;
  if (previousApiKey === undefined) delete process.env.API_KEY;
  else process.env.API_KEY = previousApiKey;
  if (previousHandoffToken === undefined) delete process.env.LUNA_BACKEND_HANDOFF_TOKEN;
  else process.env.LUNA_BACKEND_HANDOFF_TOKEN = previousHandoffToken;
  if (previousTrustedOrigin === undefined) delete process.env.LUNA_BACKEND_TRUSTED_ORIGIN;
  else process.env.LUNA_BACKEND_TRUSTED_ORIGIN = previousTrustedOrigin;
  if (previousModelTimeout === undefined) delete process.env.LUNA_CHAT_MODEL_TIMEOUT_MS;
  else process.env.LUNA_CHAT_MODEL_TIMEOUT_MS = previousModelTimeout;
  if (previousElevenLabsKey === undefined) delete process.env.ELEVENLABS_API_KEY;
  else process.env.ELEVENLABS_API_KEY = previousElevenLabsKey;
  if (previousElevenLabsVoiceId === undefined) delete process.env.ELEVENLABS_VOICE_ID;
  else process.env.ELEVENLABS_VOICE_ID = previousElevenLabsVoiceId;
  if (previousElevenLabsModel === undefined) delete process.env.ELEVENLABS_MODEL;
  else process.env.ELEVENLABS_MODEL = previousElevenLabsModel;
  globalThis.__LUNA_CREDENTIALS__ = previousCredentialState;
});

test('source Electron credentials reach the backend only through the authenticated local handoff', async () => {
  const handoffToken = 'test-only-handoff-capability-token-32bytes';
  const testCredential = 'dummy-only-gemini-secret-never-real';
  process.env.GEMINI_API_KEY = '';
  process.env.API_KEY = '';
  process.env.LUNA_BACKEND_HANDOFF_TOKEN = handoffToken;
  process.env.LUNA_BACKEND_TRUSTED_ORIGIN = baseUrl;
  globalThis.__LUNA_CREDENTIALS__ = undefined;

  const ready = await request('/api/ready');
  assert.equal(ready.status, 200);
  assert.deepEqual(ready.body, { ready: true });

  const unauthenticatedHandoff = await request('/api/internal/credentials', 'POST', {
    origin: baseUrl,
    credentials: { version: 1, geminiKeys: [{ id: 'saved', secret: testCredential }] },
  });
  assert.equal(unauthenticatedHandoff.status, 401);
  assert.equal(JSON.stringify(unauthenticatedHandoff.body).includes(testCredential), false);

  const credentials = {
    version: 1,
    geminiKeys: [{ id: 'saved', secret: testCredential, status: 'verified' }],
    elevenLabsKeys: [],
    elevenLabsVoiceId: '',
    elevenLabsModel: 'eleven_v4_turbo',
    preferredTtsProvider: 'auto',
    fallbackTtsProvider: 'gemini',
    setupComplete: true,
    health: { gemini: {}, elevenlabs: {} },
  };
  const handoff = await request('/api/internal/credentials', 'POST', {
    origin: baseUrl,
    credentials,
  }, { Authorization: `Bearer ${handoffToken}` });
  assert.equal(handoff.status, 204);
  assert.equal(JSON.stringify(handoff.body).includes(testCredential), false);

  const noCookie = await request('/api/setup-status');
  assert.equal(noCookie.status, 401);
  const wrongOrigin = await request('/api/setup-status', 'GET', undefined, {
    Cookie: `luna_desktop_session=${handoffToken}`,
    Origin: 'http://127.0.0.1:3018',
  });
  assert.equal(wrongOrigin.status, 401);

  const appSessionHeaders = {
    Cookie: `luna_desktop_session=${handoffToken}`,
    Origin: baseUrl,
  };
  const setupStatus = await request('/api/setup-status', 'GET', undefined, appSessionHeaders);
  assert.equal(setupStatus.status, 200);
  assert.equal(setupStatus.body.hasGeminiKey, true);
  assert.equal(JSON.stringify(setupStatus.body).includes(testCredential), false);

  const chat = await request('/api/chat', 'POST', {
    message: 'Hello', history: [], persona: 'balanced', userName: 'Tester', userTitle: 'Tester',
    memories: [], languageMode: 'english', conversationStyle: 'natural',
  }, appSessionHeaders);
  assert.equal(chat.status, 200);
  assert.equal(chat.body.reply, 'नमस्ते Aarav, सब ठीक है।');
  assert.equal(JSON.stringify(chat.body).includes(testCredential), false);
});

test('passive UI health checks never make provider discovery calls', async () => {
  const before = catalogRequests;
  const result = await request('/api/health?probe=0');
  assert.equal(result.status, 200);
  assert.equal(catalogRequests, before);
});

test('health stays degraded when Gemini model discovery cannot be verified', async () => {
  const result = await request('/api/health');
  assert.equal(result.status, 200);
  assert.equal(result.body.status, 'degraded');
  assert.equal(result.body.geminiReachable, false);
  assert.equal(result.body.model, null);
});

test('health reports online only after mocked Gemini model discovery succeeds', async () => {
  modelCatalogMode = 'available';
  const result = await request('/api/health?refresh=1');
  assert.equal(result.status, 200);
  assert.equal(result.body.status, 'online');
  assert.equal(result.body.geminiReachable, true);
  assert.equal(result.body.model, 'gemini-3-flash-preview');
  assert.equal(JSON.stringify(result.body).includes('luna-test-only-key'), false);
});

test('setup status reports configuration presence without returning credentials', async () => {
  const result = await request('/api/setup-status');
  assert.equal(result.status, 200);
  assert.equal(result.body.hasGeminiKey, true);
  assert.equal(result.body.hasElevenLabsKey, true);
  assert.equal(JSON.stringify(result.body).includes('luna-test-only-key'), false);
  assert.equal(JSON.stringify(result.body).includes('eleven-test-only-key'), false);
  assert.equal(JSON.stringify(result.body).includes('voice-test-id'), false);
});

test('Gemini rotates once after a key-specific authentication failure', async () => {
  keyRotationMode = 'first-key-invalid';
  keyRotationRequestCount = 0;
  process.env.GEMINI_API_KEY = '';
  globalThis.__LUNA_CREDENTIALS__ = {
    geminiKeys: [
      { id: 'first', secret: 'test-managed-gemini-first' },
      { id: 'second', secret: 'test-managed-gemini-second' },
    ],
    health: { gemini: {}, elevenlabs: {} },
  };
  const result = await request('/api/chat', 'POST', {
    message: 'Hello', history: [], persona: 'balanced', userName: 'Tester', userTitle: 'Tester',
    memories: [], languageMode: 'english', conversationStyle: 'natural',
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.reply, 'नमस्ते Aarav, सब ठीक है।');
  assert.equal(keyRotationRequestCount, 2);
});

test('Gemini project quota does not rotate through additional keys', async () => {
  geminiGenerationRequestCount = 0;
  process.env.GEMINI_API_KEY = '';
  globalThis.__LUNA_CREDENTIALS__ = {
    geminiKeys: [
      { id: 'first', secret: 'test-managed-quota-first' },
      { id: 'second', secret: 'test-managed-quota-second' },
    ],
    health: { gemini: {}, elevenlabs: {} },
  };
  generationMode = 'quota';
  const result = await request('/api/chat', 'POST', {
    message: 'Hello', history: [], persona: 'balanced', userName: 'Tester', userTitle: 'Tester', memories: [], languageMode: 'english',
  });
  assert.equal(result.status, 429);
  assert.equal(result.body.failureCode, 'GEMINI_QUOTA');
  assert.equal(geminiGenerationRequestCount, 1);
});

test('chat uses one current message, applies persona instructions, and keeps replies server-side', async () => {
  generationMode = 'complete';
  generatedModels = [];
  const result = await request('/api/chat', 'POST', {
    message: 'मुझे पढ़ाई के लिए एक प्लान बनाकर दो',
    history: [
      { role: 'user', content: `पहले का सवाल ${'x'.repeat(5000)}` },
      { role: 'model', content: `पहला जवाब ${'y'.repeat(5000)}` },
      { role: 'user', content: 'मुझे पढ़ाई के लिए एक प्लान बनाकर दो' },
    ],
    persona: 'academic',
    userName: 'Aarav',
    userTitle: 'Aarav',
    memories: [],
    languageMode: 'hindi',
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.reply, 'नमस्ते Aarav, सब ठीक है।');
  assert.equal(result.body.model, 'gemini-3-flash-preview');
  assert.deepEqual(generatedModels, ['gemini-3-flash-preview']);
  assert.deepEqual(generatedRequest.generationConfig.thinkingConfig, { thinkingLevel: 'low' });
  const submittedTurns = generatedRequest.contents;
  assert.equal(submittedTurns.length, 3);
  assert.equal(submittedTurns[1].parts[0].text, `पहला जवाब ${'y'.repeat(5000)}`);
  assert.equal(submittedTurns[2].parts[0].text, 'मुझे पढ़ाई के लिए एक प्लान बनाकर दो');
  assert.equal(submittedTurns.filter((turn: any) => turn.parts[0].text === 'मुझे पढ़ाई के लिए एक प्लान बनाकर दो').length, 1);
  assert.ok(submittedTurns.slice(0, 2).reduce((sum: number, turn: any) => sum + turn.parts[0].text.length, 0) <= 9000);
  assert.match(generatedRequest.systemInstruction.parts[0].text, /study partner/);
  assert.match(generatedRequest.systemInstruction.parts[0].text, /Gen-Z baddie-girl vibe/i);
  assert.match(generatedRequest.systemInstruction.parts[0].text, /confident, playful, expressive, stylish, and conversational/i);
  assert.match(generatedRequest.systemInstruction.parts[0].text, /silently choose the tone that fits the moment/i);
  assert.match(generatedRequest.systemInstruction.parts[0].text, /NATURAL, HAPPY, EXCITED, PLAYFUL, CUTE, TENDER, CARING, CALM, SERIOUS, SURPRISED, or SUPPORTIVE/);
  assert.match(generatedRequest.systemInstruction.parts[0].text, /never output the style label, SSML, emotion tags, or stage directions/i);
  assert.equal(JSON.stringify(result.body).includes('luna-test-only-key'), false);
});

test('simple greetings use minimal Gemini 3 thinking and a concise output cap', async () => {
  generationMode = 'complete';
  const result = await request('/api/chat', 'POST', { message: 'hello', history: [] });

  assert.equal(result.status, 200);
  assert.deepEqual(generatedRequest.generationConfig.thinkingConfig, { thinkingLevel: 'minimal' });
  assert.equal(generatedRequest.generationConfig.maxOutputTokens, 128);
});

test('chat falls back promptly when a preferred model returns a transient error', async () => {
  generationMode = 'first-model-unavailable';
  generatedModels = [];
  const result = await request('/api/chat', 'POST', { message: 'नमस्ते', history: [] });

  assert.equal(result.status, 200);
  assert.equal(result.body.model, 'gemini-flash-latest');
  assert.deepEqual(generatedModels, [
    'gemini-3-flash-preview',
    'gemini-3-flash-preview',
    'gemini-flash-latest',
  ]);
  generationMode = 'complete';
});

test('chat skips a model that times out and quickly tries the next candidate', async () => {
  generationMode = 'first-model-times-out';
  generatedModels = [];
  const result = await request('/api/chat', 'POST', { message: 'नमस्ते', history: [] });

  assert.equal(result.status, 200);
  assert.equal(result.body.model, 'gemini-flash-latest');
  assert.deepEqual(generatedModels, ['gemini-3-flash-preview', 'gemini-flash-latest']);
  generationMode = 'complete';
});

test('chat stops on project quota exhaustion instead of requesting other model IDs', async () => {
  generationMode = 'quota';
  generatedModels = [];
  const result = await request('/api/chat', 'POST', { message: 'नमस्ते', history: [] });

  assert.equal(result.status, 429);
  assert.match(result.body.failureCode, /GEMINI_QUOTA/);
  assert.match(result.body.error, /project quota is exhausted/i);
  assert.deepEqual(generatedModels, ['gemini-3-flash-preview']);
  assert.equal(JSON.stringify(result.body).includes('luna-test-only-key'), false);
  generationMode = 'complete';
});

test('chat does not return a response that hit the output limit as complete', async () => {
  generationMode = 'max-tokens';
  const result = await request('/api/chat', 'POST', { message: 'लंबा सवाल', history: [] });
  assert.equal(result.status, 502);
  assert.equal(result.body.reply, undefined);
  assert.match(result.body.error, /stopped before finishing the reply/i);
  assert.equal(JSON.stringify(result.body).includes('अधूरा जवाब'), false);
  generationMode = 'complete';
});

test('stream returns done only after a complete mocked Gemini response', async () => {
  streamMode = 'complete';
  const result = await request('/api/chat/stream', 'POST', { message: 'नमस्ते', history: [] });
  assert.equal(result.status, 200);
  assert.match(result.body, /Mock stream/);
  assert.match(result.body, /"done":true/);
  assert.match(result.body, /"geminiFirstTokenMs":\d+/);
  assert.match(result.body, /"geminiCompleteMs":\d+/);
  assert.doesNotMatch(result.body, /"error"/);
});

test('stream accepts microphone audio in the same chat generation request', async () => {
  streamMode = 'complete';
  streamRequest = null;
  const result = await request('/api/chat/stream', 'POST', {
    message: 'Listen to this voice message and reply naturally.',
    history: [],
    audio: {
      mimeType: 'audio/webm;codecs=opus',
      data: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcY',
    },
  });

  assert.equal(result.status, 200);
  const userTurn = streamRequest.contents.at(-1);
  assert.equal(userTurn.role, 'user');
  assert.equal(userTurn.parts[0].text, 'Listen to this voice message and reply naturally.');
  assert.equal(userTurn.parts[1].inlineData.mimeType, 'audio/webm');
  assert.equal(userTurn.parts[1].inlineData.data, 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcY');
});

test('stream rejects malformed voice attachments before contacting Gemini', async () => {
  generatedModels = [];
  const result = await request('/api/chat/stream', 'POST', {
    message: 'Listen to this voice message.',
    history: [],
    audio: { mimeType: 'audio/webm', data: 'not-valid-base64' },
  });
  assert.equal(result.status, 400);
  assert.deepEqual(generatedModels, []);
});

test('stream reports an explicit failure after partial provider output', async () => {
  streamMode = 'break-after-first-chunk';
  const result = await request('/api/chat/stream', 'POST', { message: 'नमस्ते', history: [] });
  assert.equal(result.status, 200);
  assert.match(result.body, /Mock stream/);
  assert.match(result.body, /"error":"The connection interrupted LUNA’s reply/);
  assert.match(result.body, /"done":true/);
});

test('stream reports quota exhaustion without trying more models or exposing provider text', async () => {
  streamMode = 'quota-before-output';
  generatedModels = [];
  const result = await request('/api/chat/stream', 'POST', { message: 'नमस्ते', history: [] });
  assert.equal(result.status, 200);
  assert.match(result.body, /GEMINI_QUOTA/);
  assert.match(result.body, /project quota is exhausted/i);
  assert.doesNotMatch(result.body, /luna-test-only-key|quota error containing/i);
  streamMode = 'complete';
});


test('V1 and V3 reject missing usage consent before provider requests', async () => {
  ttsRequest = null; elevenLabsRequestCount = 0;
  assert.equal((await request('/api/tts', 'POST', { text: 'Hello.', voiceEdition: 'v1' })).status, 403);
  assert.equal((await request('/api/tts/elevenlabs/stream', 'POST', { text: 'Hello.', voiceEdition: 'v3' })).status, 403);
  assert.equal(ttsRequest, null); assert.equal(elevenLabsRequestCount, 0);
});
test('V1 pins original Leda and uses metadata style without modifying spoken text', async () => {
  ttsMode = 'success';
  const text = 'नमस्ते! Hello Aarav.';
  const result = await request('/api/tts', 'POST', { text, voiceEdition: 'v1', usageAuthorized: true, emotion: 'calm', voiceName: 'Other' });
  assert.equal(result.status, 200);
  assert.equal(ttsRequest.model, 'gemini-3.8-flash-tts');
  assert.equal(ttsRequest.generation_config.speech_config[0].voice, 'Leda');
  assert.equal(ttsRequest.input[0].content[0].text, text);
  assert.match(ttsRequest.input[0].content[0].annotations[0].style, /calm/);
});
test('V3 uses v4 HTTP streaming with saved server voice and documented tags', async () => {
  elevenLabsMode = 'success'; elevenLabsRequestCount = 0;
  const result = await request('/api/tts/elevenlabs/stream', 'POST', { text: 'क्या हुआ?', voiceEdition: 'v3', usageAuthorized: true, emotion: 'curious', modelId: 'eleven_flash_v2_5' });
  assert.equal(result.status, 200); assert.equal(elevenLabsRequestCount, 1);
  assert.equal(elevenLabsRequest.body.model_id, 'eleven_v4');
  assert.equal(elevenLabsRequest.body.text, '[curious] क्या हुआ?');
  assert.equal(elevenLabsRequest.body.voice_settings, undefined);
});
test('TTS uses a supported Interactions request and returns a correctly wrapped WAV file', async () => {
  ttsMode = 'success';
  const result = await request('/api/tts', 'POST', { text: 'Hello LUNA.' });
  assert.equal(result.status, 200);
  assert.equal(result.body.slice(0, 4), 'RIFF');
  assert.equal(ttsRequest.model, 'gemini-3.8-flash-tts');
  assert.deepEqual(ttsRequest.response_format, { type: 'audio' });
  assert.equal(ttsRequest.store, false);
  assert.equal(ttsRequest.generation_config.speech_config[0].voice, 'Leda');
});

test('TTS quota errors are safe for the browser and do not expose provider details', async () => {
  ttsMode = 'quota';
  const result = await request('/api/tts', 'POST', { text: 'Hello LUNA.' });
  assert.equal(result.status, 429);
  assert.equal(result.body.quotaLimited, true);
  assert.equal(result.body.detail, undefined);
  assert.equal(JSON.stringify(result.body).includes('luna-test-only-key'), false);
});

test('ElevenLabs Flash streams audio through the authenticated backend without exposing its key', async () => {
  elevenLabsMode = 'success';
  const status = await request('/api/voice-status');
  assert.equal(status.body.elevenLabs.configured, true);
  assert.equal(status.body.elevenLabs.model, 'eleven_v4_turbo');
  const result = await request('/api/tts/elevenlabs/stream', 'POST', {
    text: 'नमस्ते, LUNA.',
    modelId: 'eleven_flash_v2_5',
  });
  assert.equal(result.status, 200);
  assert.equal(result.body, 'mock-eleven-audio-1mock-eleven-audio-2');
  assert.equal(elevenLabsRequest.body.model_id, 'eleven_flash_v2_5');
  assert.match(elevenLabsRequest.url, /voice-test-id\/stream/);
  assert.equal((elevenLabsRequest.headers as any)['xi-api-key'], 'eleven-test-only-key');
  assert.equal(JSON.stringify(result.body).includes('eleven-test-only-key'), false);
});

test('ElevenLabs quota errors are reported without provider details or key material', async () => {
  elevenLabsMode = 'quota';
  elevenLabsRequestCount = 0;
  const result = await request('/api/tts/elevenlabs/stream', 'POST', { text: 'Hello.', modelId: 'eleven_flash_v2_5' });
  assert.equal(result.status, 429);
  assert.equal(result.body.failureCode, 'ELEVENLABS_QUOTA');
  assert.match(result.body.error, /usage limit/i);
  assert.equal(elevenLabsRequestCount, 1, 'genuine quota errors are never retried');
  assert.doesNotMatch(JSON.stringify(result.body), /secret provider detail|eleven-test-only-key/);
  elevenLabsMode = 'success';
});

test('ElevenLabs paid-plan restrictions are distinct from quota exhaustion', async () => {
  elevenLabsMode = 'paid-plan';
  const result = await request('/api/tts/elevenlabs/stream', 'POST', { text: 'Hello.', modelId: 'eleven_flash_v2_5' });
  assert.equal(result.status, 403);
  assert.equal(result.body.failureCode, 'ELEVENLABS_PLAN_RESTRICTION');
  assert.doesNotMatch(JSON.stringify(result.body), /Free users cannot|secret provider detail|eleven-test-only-key/);
  elevenLabsMode = 'success';
});

test('ElevenLabs retries system-busy once with a bounded backoff', async () => {
  elevenLabsMode = 'system-busy-once';
  elevenLabsRequestCount = 0;
  const result = await request('/api/tts/elevenlabs/stream', 'POST', { text: 'Hello.', modelId: 'eleven_flash_v2_5' });
  assert.equal(result.status, 200);
  assert.equal(elevenLabsRequestCount, 2);
  elevenLabsMode = 'success';
});

test('ElevenLabs authentication errors do not reveal provider response bodies', async () => {
  elevenLabsMode = 'unauthorized';
  const result = await request('/api/tts/elevenlabs/stream', 'POST', { text: 'Hello.', modelId: 'eleven_flash_v2_5' });
  assert.equal(result.status, 503);
  assert.equal(result.body.failureCode, 'ELEVENLABS_AUTH');
  assert.doesNotMatch(JSON.stringify(result.body), /secret provider detail|eleven-test-only-key/);
  elevenLabsMode = 'success';
});

test('ElevenLabs HTTP 400 authentication rejection is classified without exposing provider details', async () => {
  elevenLabsMode = 'bad-request-auth';
  const result = await request('/api/tts/elevenlabs/stream', 'POST', { text: 'Hello.', modelId: 'eleven_flash_v2_5' });
  assert.equal(result.status, 503);
  assert.equal(result.body.failureCode, 'ELEVENLABS_AUTH');
  assert.doesNotMatch(JSON.stringify(result.body), /secret provider detail|eleven-test-only-key/);
  elevenLabsMode = 'success';
});

test('Eleven v4 Turbo uses the server WebSocket dialogue protocol and keeps the API key off the response', async () => {
  const oldWebSocket = (globalThis as any).WebSocket;
  const outbound: any[] = [];
  class MockWebSocket extends EventTarget {
    constructor(public readonly url: string) {
      super();
      queueMicrotask(() => this.dispatchEvent(new Event('open')));
    }
    send(raw: string) {
      const message = JSON.parse(raw);
      outbound.push(message);
      if (message.close_socket) {
        queueMicrotask(() => {
          this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ audio: Buffer.from('turbo-audio').toString('base64') }) }));
          this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ is_final: true }) }));
          this.dispatchEvent(new Event('close'));
        });
      }
    }
    close() {}
  }
  (globalThis as any).WebSocket = MockWebSocket;
  try {
    const result = await request('/api/tts/elevenlabs/stream', 'POST', { text: 'Hello LUNA.', modelId: 'eleven_v4_turbo' });
    assert.equal(result.status, 200);
    assert.equal(result.body, 'turbo-audio');
    assert.deepEqual(outbound[0].voices, ['voice-test-id']);
    assert.equal(outbound[0].xi_api_key, 'eleven-test-only-key');
    assert.match(outbound[1].inputs[0].text, /Hello LUNA/);
    assert.doesNotMatch(JSON.stringify(result.body), /eleven-test-only-key/);
  } finally {
    if (oldWebSocket === undefined) delete (globalThis as any).WebSocket;
    else (globalThis as any).WebSocket = oldWebSocket;
  }
});

test('Eleven v4 Turbo preserves the safe paid-plan error category from WebSocket frames', async () => {
  const oldWebSocket = (globalThis as any).WebSocket;
  class MockWebSocket extends EventTarget {
    constructor() { super(); queueMicrotask(() => this.dispatchEvent(new Event('open'))); }
    send(raw: string) {
      const message = JSON.parse(raw);
      if (message.close_socket) queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', {
        data: JSON.stringify({ error: 'payment_required', code: '1008', message: 'Free users cannot use library voices via the API.' }),
      })));
    }
    close() {}
  }
  (globalThis as any).WebSocket = MockWebSocket;
  try {
    const result = await request('/api/tts/elevenlabs/stream', 'POST', { text: 'Hello.', modelId: 'eleven_v4_turbo' });
    assert.equal(result.status, 403);
    assert.equal(result.body.failureCode, 'ELEVENLABS_PLAN_RESTRICTION');
    assert.doesNotMatch(JSON.stringify(result.body), /Free users cannot|eleven-test-only-key/);
  } finally {
    if (oldWebSocket === undefined) delete (globalThis as any).WebSocket;
    else (globalThis as any).WebSocket = oldWebSocket;
  }
});

test('microphone transcription keeps audio server-side and preserves Hinglish mode', async () => {
  transcriptionMode = 'success';
  transcriptionRequest = null;
  transcriptionModel = '';
  const audio = Buffer.alloc(1024, 7).toString('base64');
  const result = await request('/api/transcribe', 'POST', {
    audio,
    mimeType: 'audio/webm;codecs=opus',
    languageMode: 'hinglish',
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.transcript, 'नमस्ते, LUNA.');
  assert.equal(transcriptionModel, 'gemini-3-flash-preview');
  const parts = transcriptionRequest.contents[0].parts;
  assert.match(parts[0].text, /Hindi-English code-switching/);
  assert.equal(parts[1].inlineData.mimeType, 'audio/webm');
  assert.equal(parts[1].inlineData.data, audio);
  assert.equal(JSON.stringify(result.body).includes('luna-test-only-key'), false);
});

test('microphone transcription rejects unsupported and malformed audio before contacting Gemini', async () => {
  transcriptionRequest = null;
  const audio = Buffer.alloc(1024, 7).toString('base64');
  const unsupported = await request('/api/transcribe', 'POST', { audio, mimeType: 'text/plain' });
  const malformed = await request('/api/transcribe', 'POST', { audio: 'not base64!', mimeType: 'audio/webm' });
  assert.equal(unsupported.status, 415);
  assert.equal(malformed.status, 400);
  assert.equal(transcriptionRequest, null);
});

test('microphone transcription quota errors are clear and do not reveal provider details', async () => {
  transcriptionMode = 'quota';
  const result = await request('/api/transcribe', 'POST', {
    audio: Buffer.alloc(1024, 7).toString('base64'),
    mimeType: 'audio/webm',
    languageMode: 'english',
  });
  assert.equal(result.status, 429);
  assert.match(result.body.error, /project quota is exhausted/i);
  assert.equal(result.body.failureCode, 'GEMINI_QUOTA');
  assert.equal(JSON.stringify(result.body).includes('luna-test-only-key'), false);
  transcriptionMode = 'success';
});

test('chat rate limiting ignores spoofed X-Forwarded-For values', async () => {
  let last = { status: 0, body: null as any };
  for (let i = 0; i < 31; i++) {
    last = await request('/api/tts', 'POST', { text: '' }, { 'X-Forwarded-For': `198.51.100.${i + 1}` });
  }
  assert.equal(last.status, 429);
  assert.match(last.body.error, /Too many requests/);
});
