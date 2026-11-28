import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeIndusWavPcm16Mono, joinIndusWavPcm16MonoPackets } from '../src/utils/indusAudio';

function wavPacket(sampleRate = 24000, samples = [-16384, 0, 16384]): Uint8Array {
  const pcmBytes = samples.length * 2;
  const bytes = Buffer.alloc(44 + pcmBytes);
  bytes.write('RIFF', 0, 'ascii');
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVE', 8, 'ascii');
  bytes.write('fmt ', 12, 'ascii');
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(sampleRate, 24);
  bytes.writeUInt32LE(sampleRate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36, 'ascii');
  bytes.writeUInt32LE(pcmBytes, 40);
  samples.forEach((sample, index) => bytes.writeInt16LE(sample, 44 + index * 2));
  return new Uint8Array(bytes);
}

test('Inaya WAV parser preserves signed 16-bit mono 24 kHz PCM as float samples', () => {
  const parsed = decodeIndusWavPcm16Mono(wavPacket());
  assert.equal(parsed.sampleRate, 24000);
  assert.deepEqual([...parsed.samples], [-0.5, 0, 0.5]);
});

test('Inaya WAV parser rejects truncated or misdeclared packet lengths', () => {
  const truncated = wavPacket().slice(0, -1);
  assert.throws(() => decodeIndusWavPcm16Mono(truncated), /truncated WAV packet/);
  const invalidLength = wavPacket();
  new DataView(invalidLength.buffer).setUint32(4, 1, true);
  assert.throws(() => decodeIndusWavPcm16Mono(invalidLength), /truncated WAV packet/);
});

test('Inaya WAV parser rejects incorrect sample rates instead of changing playback pitch', () => {
  assert.throws(() => decodeIndusWavPcm16Mono(wavPacket(16000)), /unsupported sample rate/);
});

test('Inaya capture pack joins ordered PCM packets into one playable WAV', () => {
  const joined = joinIndusWavPcm16MonoPackets([wavPacket(24000, [-16384, 0]), wavPacket(24000, [16384])]);
  const parsed = decodeIndusWavPcm16Mono(joined);
  assert.equal(parsed.sampleRate, 24000);
  assert.deepEqual([...parsed.samples], [-0.5, 0, 0.5]);
});

test('Inaya capture pack rejects empty or mixed-rate packets', () => {
  assert.throws(() => joinIndusWavPcm16MonoPackets([]), /No Inaya audio packets/);
  assert.throws(() => joinIndusWavPcm16MonoPackets([wavPacket(24000), wavPacket(16000)]), /unsupported sample rate/);
});
