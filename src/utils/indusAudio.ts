export interface IndusPcmAudio {
  sampleRate: number;
  samples: Float32Array;
}

/** Decode one validated Inaya worker WAV packet into mono float PCM. */
export function decodeIndusWavPcm16Mono(wav: Uint8Array): IndusPcmAudio {
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const readFourCc = (offset: number) => String.fromCharCode(
    view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3),
  );

  if (wav.byteLength < 44 || readFourCc(0) !== 'RIFF' || readFourCc(8) !== 'WAVE') {
    throw new Error('Inaya returned an invalid WAV packet.');
  }
  if (view.getUint32(4, true) !== wav.byteLength - 8) {
    throw new Error('Inaya returned a truncated WAV packet.');
  }

  let format: number | null = null;
  let channels: number | null = null;
  let sampleRate: number | null = null;
  let byteRate: number | null = null;
  let blockAlign: number | null = null;
  let bitsPerSample: number | null = null;
  let dataOffset = -1;
  let dataLength = -1;

  for (let offset = 12; offset + 8 <= wav.byteLength;) {
    const id = readFourCc(offset);
    const length = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (body + length > wav.byteLength) throw new Error('Inaya returned a truncated WAV chunk.');
    if (id === 'fmt ') {
      if (length < 16) throw new Error('Inaya returned an incomplete WAV format header.');
      format = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      byteRate = view.getUint32(body + 8, true);
      blockAlign = view.getUint16(body + 12, true);
      bitsPerSample = view.getUint16(body + 14, true);
    } else if (id === 'data') {
      if (dataOffset !== -1) throw new Error('Inaya returned duplicate WAV audio data.');
      dataOffset = body;
      dataLength = length;
    }
    offset = body + length + (length % 2);
  }

  if (format !== 1 || channels !== 1 || bitsPerSample !== 16 || blockAlign !== 2
    || !sampleRate || byteRate !== sampleRate * blockAlign || dataOffset < 0 || dataLength < 2 || dataLength % blockAlign !== 0) {
    throw new Error('Inaya returned an unsupported audio format.');
  }
  // The pinned Indus model emits 24 kHz mono PCM. Reject unexpected rates so
  // audio is never played at the wrong pitch or speed.
  if (sampleRate !== 24000) throw new Error('Inaya returned audio at an unsupported sample rate.');

  const samples = new Float32Array(dataLength / 2);
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(dataOffset + i * 2, true) / 32768;
  return { sampleRate, samples };
}

/** Joins ordered worker WAV packets into one playable, header-validated WAV file. */
export function joinIndusWavPcm16MonoPackets(packets: readonly Uint8Array[]): Uint8Array {
  if (!packets.length) throw new Error('No Inaya audio packets were captured.');
  const decoded = packets.map(decodeIndusWavPcm16Mono);
  if (decoded.some((packet) => packet.sampleRate !== decoded[0].sampleRate)) {
    throw new Error('Inaya audio packets use inconsistent sample rates.');
  }
  const sampleCount = decoded.reduce((total, packet) => total + packet.samples.length, 0);
  const dataLength = sampleCount * 2;
  if (dataLength > 256 * 1024 * 1024) throw new Error('The captured Inaya sample is too large to export safely.');
  const wav = new Uint8Array(44 + dataLength);
  const view = new DataView(wav.buffer);
  const writeText = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index++) view.setUint8(offset + index, value.charCodeAt(index));
  };
  writeText(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, decoded[0].sampleRate, true);
  view.setUint32(28, decoded[0].sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, dataLength, true);
  let sampleIndex = 0;
  for (const packet of decoded) {
    for (const sample of packet.samples) {
      const pcm = Math.max(-32768, Math.min(32767, Math.round(sample * 32768)));
      view.setInt16(44 + sampleIndex * 2, pcm, true);
      sampleIndex++;
    }
  }
  return wav;
}
