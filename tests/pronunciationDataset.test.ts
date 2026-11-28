import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { PRONUNCIATION_CASES, PRONUNCIATION_DATASET_POLICY } from './fixtures/pronunciationCases';
import { getRomanizedHindiEntry, splitSpeechTextForLocalHindiEngine } from '../src/utils/hindiPronunciation';

function readWavHeader(path: string): { sampleRate: number; channels: number; bitsPerSample: number } {
  return parseWavHeader(readFileSync(resolve(process.cwd(), path)));
}

function parseWavHeader(data: Buffer): { sampleRate: number; channels: number; bitsPerSample: number } {
  assert.ok(data.length >= 44, 'Truncated WAV header');
  assert.equal(data.toString('ascii', 0, 4), 'RIFF');
  assert.equal(data.toString('ascii', 8, 12), 'WAVE');
  return {
    channels: data.readUInt16LE(22),
    sampleRate: data.readUInt32LE(24),
    bitsPerSample: data.readUInt16LE(34),
  };
}

test('pronunciation dataset covers each requested category and keeps candidates unapproved', () => {
  assert.equal(PRONUNCIATION_CASES.length, 44);
  for (const category of ['proper-name', 'laughter', 'English-loanword', 'Hindi-word'] as const) {
    assert.ok(PRONUNCIATION_CASES.some((item) => item.category === category), `missing ${category}`);
  }
  for (const item of PRONUNCIATION_CASES.filter((entry) => entry.category !== 'Hindi-word')) {
    assert.equal(item.ownerApproval, 'pending-listening', item.id);
    assert.equal(item.selectedMethod, null, item.id);
    assert.ok(item.methods.some((method) => method.id === 'inaya-original'), item.id);
    assert.ok(item.methods.some((method) => method.id === 'inaya-candidate'), item.id);
  }
  assert.equal(PRONUNCIATION_DATASET_POLICY.referenceAudioCopied, false);
  assert.equal(PRONUNCIATION_DATASET_POLICY.externalAudioUpload, false);
  assert.equal(PRONUNCIATION_DATASET_POLICY.inayaEmotionTagsSupported, false);
});

for (const item of PRONUNCIATION_CASES) {
  test(`pronunciation fixture WAVs are valid 24 kHz mono PCM: ${item.id}`, { skip: process.env.LUNA_VERIFY_GENERATED_AUDIO !== '1' ? 'Requires separately generated Inaya WAVs; not included in sanitized source' : false }, () => {
    for (const method of item.methods.filter((candidate) => candidate.wavPath)) {
      const wav = readWavHeader(method.wavPath!);
      assert.equal(wav.sampleRate, 24000, `${item.id}/${method.id}`);
      assert.equal(wav.channels, 1, `${item.id}/${method.id}`);
      assert.equal(wav.bitsPerSample, 16, `${item.id}/${method.id}`);
      assert.ok(existsSync(resolve(process.cwd(), method.wavPath!)), `${item.id}/${method.id}`);
    }
  });
}

test('the requested owner name candidate is speech-only and not an English-to-Hindi routing marker', () => {
  assert.deepEqual(getRomanizedHindiEntry('aarav'), {
    devanagari: 'आरव', intendedPronunciation: 'aarav', countsAsHindiMarker: false,
  });
  assert.deepEqual(splitSpeechTextForLocalHindiEngine('Aarav, आज तुम्हारा दिन कैसा रहा?', 'indus-inaya'), [
    { text: 'आरव, आज तुम्हारा दिन कैसा रहा?', language: 'hi' },
  ]);
  assert.deepEqual(splitSpeechTextForLocalHindiEngine('Aarav, how was your day?', 'indus-inaya'), [
    { text: 'Aarav, how was your day?', language: 'en' },
  ]);
});

test('Inaya treats unsupported laughter markup as literal text, not an emotion control', () => {
  assert.deepEqual(splitSpeechTextForLocalHindiEngine('अच्छा, <laugh> चलो आगे बताओ।', 'indus-inaya'), [
    { text: 'अच्छा, < laugh> चलो आगे बताओ।', language: 'hi' },
  ]);
  assert.equal(PRONUNCIATION_DATASET_POLICY.inayaEmotionTagsSupported, false);
});

// Synthetic container coverage is separate from the 44 real-engine artifact checks.
test('synthetic PCM header is deterministic and is not presented as voice output', () => {
  const data = Buffer.alloc(44 + 480);
  data.write('RIFF', 0); data.writeUInt32LE(data.length - 8, 4); data.write('WAVE', 8);
  data.write('fmt ', 12); data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22); data.writeUInt32LE(24000, 24); data.writeUInt32LE(48000, 28);
  data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(480, 40);
  assert.deepEqual(parseWavHeader(data), { channels: 1, sampleRate: 24000, bitsPerSample: 16 });
  assert.throws(() => parseWavHeader(Buffer.alloc(43)), /Truncated/);
  const invalid = Buffer.from(data); invalid.write('NOPE', 0); assert.throws(() => parseWavHeader(invalid));
  assert.equal(data.readUInt16LE(34), 16); assert.equal(data.readUInt32LE(40), data.length - 44);
  assert.ok(data.subarray(44).every(byte => byte === 0));
});
