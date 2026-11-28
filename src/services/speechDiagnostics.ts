/**
 * Opt-in, session-only speech diagnostics for the development quality lab.
 * Text remains in this renderer's memory only; it is never written to storage
 * or sent to the console/network by this module.
 */

export type SpeechDiagnosticEngine = 'indus' | 'kokoro' | 'webspeech' | 'gemini' | 'elevenlabs' | 'unknown';
export type SpeechDiagnosticStatus = 'queued' | 'synthesizing' | 'playing' | 'completed' | 'failed' | 'cancelled';

export interface SpeechDiagnosticSegment {
  index: number;
  text: string;
  language: 'hi' | 'en';
  engine: SpeechDiagnosticEngine;
  reason: string;
  corrections: string[];
  voiceName?: string;
  voiceLanguage?: string;
  voiceURI?: string;
  status: SpeechDiagnosticStatus;
  sampleRate?: number;
  chunkCount?: number;
  workerFirstAudioMs?: number;
  workerSynthesisMs?: number;
  interChunkGapCount?: number;
  maxInterChunkGapMs?: number;
  timings: {
    textReadyMs?: number | null;
    requestStartedMs?: number | null;
    audioReadyMs?: number | null;
    decodeReadyMs?: number | null;
    playbackStartedMs?: number | null;
    playbackEndedMs?: number | null;
    interSegmentGapMs?: number | null;
  };
}

export interface SpeechDiagnosticTrace {
  id: string;
  createdAt: string;
  mode: 'complete' | 'streaming' | 'quality-lab';
  requestedEngine: string;
  originalText: string;
  speechPreparedText: string;
  status: SpeechDiagnosticStatus;
  note: string;
  segments: SpeechDiagnosticSegment[];
}

type Listener = () => void;
const MAX_TRACES = 8;
const MAX_TEXT_CHARS_PER_TRACE = 50_000;
const MAX_SEGMENTS_PER_TRACE = 160;
let captureEnabled = false;
let nextId = 1;
let traces: SpeechDiagnosticTrace[] = [];
const listeners = new Set<Listener>();

function notify(): void {
  for (const listener of listeners) {
    try { listener(); } catch { /* Diagnostics must never interrupt speech playback. */ }
  }
}

function traceById(id: string): SpeechDiagnosticTrace | undefined {
  return traces.find((trace) => trace.id === id);
}

export const speechDiagnostics = {
  isEnabled(): boolean {
    return captureEnabled;
  },

  setEnabled(enabled: boolean): void {
    captureEnabled = enabled;
    notify();
  },

  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  snapshot(): SpeechDiagnosticTrace[] {
    return traces.map((trace) => ({ ...trace, segments: trace.segments.map((segment) => ({ ...segment, corrections: [...segment.corrections], timings: { ...segment.timings } })) }));
  },

  begin(input: { mode: SpeechDiagnosticTrace['mode']; requestedEngine: string; originalText: string }): string | null {
    if (!captureEnabled) return null;
    const id = `speech-${Date.now()}-${nextId++}`;
    traces = [...traces, {
      id,
      createdAt: new Date().toISOString(),
      mode: input.mode,
      requestedEngine: input.requestedEngine,
      originalText: input.originalText.slice(0, MAX_TEXT_CHARS_PER_TRACE),
      speechPreparedText: '',
      status: 'queued' as const,
      note: '',
      segments: [],
    }].slice(-MAX_TRACES);
    notify();
    return id;
  },

  setOriginalText(id: string | null, text: string): void {
    if (!id) return;
    const trace = traceById(id);
    if (!trace) return;
    trace.originalText = text.slice(0, MAX_TEXT_CHARS_PER_TRACE);
    notify();
  },

  setPreparedText(id: string | null, text: string): void {
    if (!id) return;
    const trace = traceById(id);
    if (!trace) return;
    trace.speechPreparedText = text.slice(0, MAX_TEXT_CHARS_PER_TRACE);
    notify();
  },

  addSegment(id: string | null, segment: Omit<SpeechDiagnosticSegment, 'status' | 'timings'>): void {
    if (!id) return;
    const trace = traceById(id);
    if (!trace) return;
    if (!trace.segments.some((item) => item.index === segment.index) && trace.segments.length >= MAX_SEGMENTS_PER_TRACE) return;
    const existing = trace.segments.find((item) => item.index === segment.index);
    const next: SpeechDiagnosticSegment = { ...segment, status: 'queued', timings: existing?.timings || {} };
    if (existing) Object.assign(existing, next);
    else trace.segments.push(next);
    trace.segments.sort((a, b) => a.index - b.index);
    notify();
  },

  updateSegment(id: string | null, index: number, update: Partial<SpeechDiagnosticSegment>): void {
    if (!id) return;
    const trace = traceById(id);
    const segment = trace?.segments.find((item) => item.index === index);
    if (!trace || !segment) return;
    const { timings, ...rest } = update;
    Object.assign(segment, rest);
    if (timings) segment.timings = { ...segment.timings, ...timings };
    notify();
  },

  updateTimings(id: string | null, index: number, timings: SpeechDiagnosticSegment['timings']): void {
    if (!id) return;
    const trace = traceById(id);
    const segment = trace?.segments.find((item) => item.index === index);
    if (!trace || !segment) return;
    segment.timings = { ...segment.timings, ...timings };
    notify();
  },

  setStatus(id: string | null, status: SpeechDiagnosticStatus, note = ''): void {
    if (!id) return;
    const trace = traceById(id);
    if (!trace) return;
    const isTerminal = trace.status === 'completed' || trace.status === 'failed' || trace.status === 'cancelled';
    if (isTerminal && trace.status !== status) return;
    trace.status = status;
    if (note) trace.note = note;
    notify();
  },

  clear(): void {
    traces = [];
    notify();
  },
};
