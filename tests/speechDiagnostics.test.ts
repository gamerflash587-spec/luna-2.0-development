import assert from 'node:assert/strict';
import test from 'node:test';
import { speechDiagnostics } from '../src/services/speechDiagnostics';

test('speech diagnostics are disabled by default and capture no text unless enabled', () => {
  speechDiagnostics.setEnabled(false);
  speechDiagnostics.clear();
  assert.equal(speechDiagnostics.begin({ mode: 'complete', requestedEngine: 'auto', originalText: 'private test text' }), null);
  assert.deepEqual(speechDiagnostics.snapshot(), []);
});

test('opt-in diagnostic trace records original and prepared text, segment route, timings and completion', () => {
  speechDiagnostics.setEnabled(true);
  speechDiagnostics.clear();
  const id = speechDiagnostics.begin({ mode: 'quality-lab', requestedEngine: 'offline', originalText: 'Hello, Luna.' });
  assert.ok(id);
  speechDiagnostics.setPreparedText(id, 'Hello, Luna.');
  speechDiagnostics.addSegment(id, {
    index: 1,
    text: 'Hello, Luna.',
    language: 'en',
    engine: 'webspeech',
    reason: 'English segment; matching Windows voice selected.',
    corrections: [],
  });
  speechDiagnostics.updateSegment(id, 1, { voiceName: 'Test voice', voiceLanguage: 'en-IN', status: 'playing' });
  speechDiagnostics.updateTimings(id, 1, { playbackStartedMs: 20, playbackEndedMs: 800 });
  speechDiagnostics.setStatus(id, 'completed');
  const [trace] = speechDiagnostics.snapshot();
  assert.equal(trace.originalText, 'Hello, Luna.');
  assert.equal(trace.speechPreparedText, 'Hello, Luna.');
  assert.equal(trace.segments[0].engine, 'webspeech');
  assert.equal(trace.segments[0].voiceName, 'Test voice');
  assert.equal(trace.segments[0].timings.playbackEndedMs, 800);
  assert.equal(trace.status, 'completed');
  speechDiagnostics.setEnabled(false);
  speechDiagnostics.clear();
});

test('speech diagnostic memory is bounded to the latest eight requests', () => {
  speechDiagnostics.setEnabled(true);
  speechDiagnostics.clear();
  for (let index = 0; index < 10; index++) {
    speechDiagnostics.begin({ mode: 'complete', requestedEngine: 'auto', originalText: `trace ${index}` });
  }
  const traces = speechDiagnostics.snapshot();
  assert.equal(traces.length, 8);
  assert.equal(traces[0].originalText, 'trace 2');
  assert.equal(traces[7].originalText, 'trace 9');
  speechDiagnostics.setEnabled(false);
  speechDiagnostics.clear();
});

test('terminal diagnostic state cannot be overwritten by a later cancellation', () => {
  speechDiagnostics.setEnabled(true);
  speechDiagnostics.clear();
  const id = speechDiagnostics.begin({ mode: 'complete', requestedEngine: 'auto', originalText: 'sample' });
  speechDiagnostics.setStatus(id, 'completed');
  speechDiagnostics.setStatus(id, 'cancelled', 'late stop event');
  assert.equal(speechDiagnostics.snapshot()[0].status, 'completed');
  speechDiagnostics.setEnabled(false);
  speechDiagnostics.clear();
});
