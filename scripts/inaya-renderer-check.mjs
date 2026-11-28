import { speechService } from '/src/services/speechService.ts';
import { joinIndusWavPcm16MonoPackets } from '/src/utils/indusAudio.ts';
import { selectedVoiceOptions } from '/src/utils/voiceSelection.ts';

// Called only by the optional Electron test entry, with fixed public listening texts.
export async function measure(text, mode) {
  const packets = [], arrivals = [], segments = new Map(), routes = new Set();
  let starts = 0, error = '', stopRequested = false;
  const options = {
    engine: 'offline', fallbackEngine: 'offline', localHindiEngine: 'indus-inaya',
    forceInayaForTest: mode !== 'normal', applyVerifiedHindiCorrections: false,
    applyRomanizedHindiDictionary: false,
  };
  if (mode.startsWith('v2')) Object.assign(options, selectedVoiceOptions({ lunaVoice: 'v2' }), { forceInayaForTest: false });
  if (mode === 'replace') {
    void speechService.speak('यह पिछला जवाब है।', options);
    await new Promise(resolve => setTimeout(resolve, 60));
  }
  const start = performance.now();
  const elapsed = () => Math.round(performance.now() - start);
  // Observe buffers handed to Web Audio before device resampling. Retain only
  // comparisons and counts. The physical device and its output remain unobserved.
  const scheduled = [];
  let ended = 0, outputRate = null, outputLatencyMs = null;
  const originalStart = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...args) {
    const result = originalStart.apply(this, args);
    if (this.buffer) {
      scheduled.push(this.buffer);
      outputRate = this.context.sampleRate;
      outputLatencyMs = Math.round((this.context.outputLatency || 0) * 1000);
      this.addEventListener('ended', () => ended++, { once: true });
    }
    return result;
  };
  try { await new Promise(resolve => {
    const finish = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(() => { error = 'test timeout'; speechService.stop(); finish(); }, 120000);
    Object.assign(options, {
      onStart: () => {
        starts++;
        if (mode === 'interrupt' || mode === 'v2interrupt') setTimeout(() => { stopRequested = true; speechService.stop(); finish(); }, 100);
      },
      onDiagnosticAudioChunk: (audio, index) => {
        arrivals.push({ index, ms: elapsed() });
        packets.push(new Uint8Array(audio));
      },
      onEngineUsed: engine => routes.add(engine),
      onSegmentTiming: info => segments.set(info.segment, info),
      onError: info => { error = info.message; finish(); },
      onEnd: finish,
    });
    if (mode === 'stream' || mode === 'v2stream') {
      const stream = speechService.beginStreaming(options);
      stream.push(text.slice(0, 11));
      stream.push(text.slice(11));
      stream.finish();
    } else void speechService.speak(text, options);
  });
    // Web Audio can notify LUNA's completion listener before this observer.
    // Allow the final ended event to finish dispatch before reading the counters.
    await new Promise(resolve => setTimeout(resolve, 0));
  } finally {
    AudioBufferSourceNode.prototype.start = originalStart;
  }
  const playbackMs = elapsed();
  let mismatchedBuffers = 0;
  scheduled.forEach((buffer, i) => {
    const packet = packets[i];
    if (!packet || buffer.sampleRate !== 24000 || buffer.length * 2 + 44 !== packet.length) { mismatchedBuffers++; return; }
    const pcm = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
    const samples = buffer.getChannelData(0);
    for (let j = 0; j < samples.length; j++) {
      if (samples[j] !== pcm.getInt16(44 + j * 2, true) / 32768) { mismatchedBuffers++; break; }
    }
  });
  const bytes = packets.length ? joinIndusWavPcm16MonoPackets(packets) : null;
  let binary = '';
  if (bytes && !stopRequested && !error && !routes.has('webspeech')) {
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return { starts, stopRequested, error, playbackMs, scheduledBuffers: scheduled.length, ended, mismatchedBuffers,
    outputRate, outputLatencyMs, routes: [...routes], arrivals, segments: [...segments.values()],
    pcmMs: bytes ? Math.round((bytes.length - 44) / 48) : 0, wav: binary ? btoa(binary) : null };
}
