import type { Message, PersonaId, LanguageMode, MemoryItem } from '../types';
import { getApiAuthHeaders } from './supabaseClient';

export interface SendMessageOptions {
  message: string;
  /** Previous turns only — the current message is sent separately. */
  history: Message[];
  persona: PersonaId;
  userName: string;
  userTitle: string;
  memories: MemoryItem[];
  languageMode: LanguageMode;
  conversationStyle?: 'natural' | 'playful' | 'focus' | 'calm';
  /** Optional microphone recording sent with the same Gemini chat request. */
  audio?: Blob;
  enableSearch?: boolean;
  onRequestStart?: () => void;
  onChunk?: (partialText: string) => void;
  onMetrics?: (metrics: ChatStreamMetrics) => void;
}

export interface ChatStreamMetrics {
  geminiFirstTokenMs?: number | null;
  geminiCompleteMs?: number | null;
}

export interface ChatResult {
  reply: string;
  offline?: boolean;
  model?: string;
}

export class ChatServiceError extends Error {
  constructor(message: string, public readonly interrupted = false, public readonly partialReply = '') {
    super(message);
    this.name = 'ChatServiceError';
  }
}

interface StreamResult {
  reply: string;
  offline: boolean;
}

async function readChatStream(
  response: Response,
  onChunk: (text: string) => void,
  onMetrics?: (metrics: ChatStreamMetrics) => void,
  signal?: AbortSignal,
): Promise<StreamResult> {
  if (!response.body) throw new ChatServiceError('The server returned an empty response. Please try again.');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';
  let streamError = '';
  let offline = false;
  let completed = false;

  const consumeEvent = (eventText: string) => {
    const data = eventText
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n');
    if (!data) return;

    let event: any;
    try {
      event = JSON.parse(data);
    } catch {
      // Ignore malformed keep-alive or intermediary events. A missing done
      // event will still make the response fail instead of passing partial text.
      return;
    }

    if (typeof event.text === 'string' && event.text) {
      fullText += event.text;
      onChunk(fullText);
    }
    if (event.metrics && typeof event.metrics === 'object') onMetrics?.(event.metrics);
    if (event.offline === true) offline = true;
    if (typeof event.error === 'string' && event.error.trim()) streamError = event.error.trim();
    if (event.done === true) completed = true;
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let boundary = buffer.search(/\r?\n\r?\n/);
      while (boundary !== -1) {
        const separator = buffer.slice(boundary).match(/^\r?\n\r?\n/)?.[0] || '\n\n';
        consumeEvent(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + separator.length);
        boundary = buffer.search(/\r?\n\r?\n/);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) consumeEvent(buffer);
  } catch {
    if (signal?.aborted) throw new ChatServiceError('LUNA’s reply was interrupted.', true, fullText);
    throw new ChatServiceError('The connection ended while LUNA was replying. Please try again.', false, fullText);
  } finally {
    reader.releaseLock();
  }

  if (streamError) throw new ChatServiceError(streamError, false, fullText);
  if (!completed) throw new ChatServiceError('LUNA’s reply was interrupted before it finished. Please try again.', false, fullText);
  if (!fullText.trim()) throw new ChatServiceError('LUNA returned an empty reply. Please try again.');
  return { reply: fullText, offline };
}

function errorMessage(data: any, fallback: string): string {
  return typeof data?.error === 'string' && data.error.trim() ? data.error.trim() : fallback;
}

async function audioToBase64(audio: Blob): Promise<{ data: string; mimeType: string }> {
  const bytes = new Uint8Array(await audio.arrayBuffer());
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return {
    data: btoa(binary),
    mimeType: (audio.type || 'audio/webm').split(';')[0].trim().toLowerCase(),
  };
}

export const chatService = {
  activeRequest: null as AbortController | null,

  abortActiveRequest(): void {
    this.activeRequest?.abort();
  },

  async sendMessage(options: SendMessageOptions): Promise<ChatResult> {
    const {
      message,
      history,
      persona,
      userName,
      userTitle,
      memories,
      languageMode,
      conversationStyle,
      enableSearch,
      audio,
      onRequestStart,
      onChunk,
      onMetrics,
    } = options;

    const controller = new AbortController();
    this.activeRequest = controller;

    try {
    const audioAttachment = audio ? await audioToBase64(audio) : undefined;
    const payload = {
      message,
      history: history
        .filter((m) => m.content.trim() && !m.isStreaming && !m.isError && !m.isInterrupted)
        .map((m) => ({ role: m.role, content: m.content })),
      persona,
      userName,
      userTitle,
      memories: memories.map((m) => ({ category: m.category, content: m.content })),
      languageMode,
      conversationStyle,
      enableSearch,
      ...(audioAttachment ? { audio: audioAttachment } : {}),
    };

    if (onChunk) {
      let response: Response;
      try {
        const authHeaders = await getApiAuthHeaders();
        onRequestStart?.();
        response = await fetch('/api/chat/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...authHeaders },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
      } catch {
        if (controller.signal.aborted) throw new ChatServiceError('LUNA’s reply was interrupted.', true);
        // Do not automatically submit a second request: the server may have
        // received the first one even if the response connection was lost.
        throw new ChatServiceError('Could not reach LUNA. Check your connection and try again.');
      }

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new ChatServiceError(errorMessage(data, `LUNA could not reply (HTTP ${response.status}).`));
      }

      return readChatStream(response, onChunk, onMetrics, controller.signal);
    }

    let response: Response;
    try {
      const authHeaders = await getApiAuthHeaders();
      onRequestStart?.();
      response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch {
      if (controller.signal.aborted) throw new ChatServiceError('LUNA’s reply was interrupted.', true);
      throw new ChatServiceError('Could not reach LUNA. Check your connection and try again.');
    }

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new ChatServiceError(errorMessage(data, `LUNA could not reply (HTTP ${response.status}).`));
    }
    if (typeof data?.reply !== 'string' || !data.reply.trim()) {
      throw new ChatServiceError('LUNA returned an empty reply. Please try again.');
    }

    return { reply: data.reply, offline: Boolean(data.offline), model: data.model };
    } finally {
      if (this.activeRequest === controller) this.activeRequest = null;
    }
  },
};
