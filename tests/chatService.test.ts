import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { chatService, ChatServiceError } from '../src/services/chatService';
import type { SendMessageOptions } from '../src/services/chatService';

const originalFetch = globalThis.fetch;

function options(onChunk?: (text: string) => void): SendMessageOptions {
  return {
    message: 'नमस्ते',
    history: [],
    persona: 'balanced',
    userName: 'Aarav',
    userTitle: 'Aarav',
    memories: [],
    languageMode: 'hindi',
    onChunk,
  };
}

function sseResponse(chunks: string[], status = 200): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(body, { status, headers: { 'Content-Type': 'text/event-stream' } });
}

afterEach(() => {
  globalThis.fetch = originalFetch;
});

test('reads split CRLF events and returns only a completed stream', async () => {
  const updates: string[] = [];
  globalThis.fetch = async () => sseResponse([
    'data: {"text":"नम',
    'स्ते"}\r\n\r\ndata: {"text":"!"}\r\n\r\ndata: {"done":true}\r\n\r\n',
  ]);

  const result = await chatService.sendMessage(options((text) => updates.push(text)));
  assert.equal(result.reply, 'नमस्ते!');
  assert.deepEqual(updates, ['नमस्ते', 'नमस्ते!']);
});

test('forwards Gemini timing events while reading the chat stream', async () => {
  const metrics: any[] = [];
  globalThis.fetch = async () => sseResponse([
    'data: {"metrics":{"geminiFirstTokenMs":42}}\n\n',
    'data: {"text":"Hi."}\n\n',
    'data: {"metrics":{"geminiFirstTokenMs":42,"geminiCompleteMs":91}}\n\n',
    'data: {"done":true}\n\n',
  ]);

  const result = await chatService.sendMessage({
    ...options(() => {}),
    onMetrics: (value) => metrics.push(value),
  });
  assert.equal(result.reply, 'Hi.');
  assert.deepEqual(metrics, [
    { geminiFirstTokenMs: 42 },
    { geminiFirstTokenMs: 42, geminiCompleteMs: 91 },
  ]);
});

test('sends recorded voice as inline audio in the single streamed chat request', async () => {
  let requestBody: any;
  globalThis.fetch = async (_input, init) => {
    requestBody = JSON.parse(String(init?.body));
    return sseResponse(['data: {"text":"I heard you."}\n\n', 'data: {"done":true}\n\n']);
  };

  const recording = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/webm;codecs=opus' });
  const result = await chatService.sendMessage({
    ...options(() => {}),
    message: 'Listen and reply naturally.',
    audio: recording,
  });

  assert.equal(result.reply, 'I heard you.');
  assert.equal(requestBody.audio.mimeType, 'audio/webm');
  assert.deepEqual([...Uint8Array.from(atob(requestBody.audio.data), (char) => char.charCodeAt(0))], [1, 2, 3, 4]);
});

test('aborting the active chat request reports an interruption', async () => {
  globalThis.fetch = async (_input, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
  });

  const pending = chatService.sendMessage(options(() => {}));
  await new Promise<void>((resolve) => setImmediate(resolve));
  chatService.abortActiveRequest();
  await assert.rejects(pending, (error: unknown) => error instanceof ChatServiceError && error.interrupted);
});

test('surfaces a stream error after partial text and never submits a second request', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return sseResponse([
      'data: {"text":"अधूरा जवाब"}\n\n',
      'data: {"error":"LUNA का जवाब बीच में रुक गया"}\n\n',
      'data: {"done":true}\n\n',
    ]);
  };

  await assert.rejects(
    chatService.sendMessage(options(() => {})),
    (error: unknown) => error instanceof ChatServiceError && /बीच में रुक गया/.test(error.message),
  );
  assert.equal(calls, 1);
});

test('does not retry a non-success streaming HTTP status as a second chat request', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return Response.json({ error: 'Too many requests.' }, { status: 429 });
  };

  await assert.rejects(chatService.sendMessage(options()), /Too many requests/);
  assert.equal(calls, 1);
});

test('rejects a stream that closes without an explicit done event', async () => {
  globalThis.fetch = async () => sseResponse(['data: {"text":"अधूरा"}\n\n']);

  await assert.rejects(chatService.sendMessage(options(() => {})), /interrupted before it finished/);
});

test('validates non-stream replies and preserves the single current message', async () => {
  let postedBody: any;
  globalThis.fetch = async (_input, init) => {
    postedBody = JSON.parse(String(init?.body));
    return Response.json({ reply: 'ठीक है', model: 'mock-model' });
  };

  const result = await chatService.sendMessage(options());
  assert.equal(result.reply, 'ठीक है');
  assert.equal(result.model, 'mock-model');
  assert.equal(postedBody.message, 'नमस्ते');
  assert.deepEqual(postedBody.history, []);
});

test('rejects an empty non-stream reply', async () => {
  globalThis.fetch = async () => Response.json({ reply: '  ' });

  await assert.rejects(chatService.sendMessage(options()), /empty reply/);
});
