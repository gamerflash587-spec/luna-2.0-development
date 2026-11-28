import React, { useEffect, useRef, useState } from 'react';
import { speechService } from '../services/speechService';
import { baseline, candidate, raw, originalCapture, candidateCapture, wavs } from '../data/bilingualSamples';

export default function BilingualListeningLab() {
  const [selected, setSelected] = useState(baseline[0]?.id || '');
  const [status, setStatus] = useState('');
  const player = useRef<HTMLAudioElement | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const stop = () => {
    const current = player.current;
    player.current = null;
    if (current) { current.onended = null; current.onerror = null; current.pause(); current.currentTime = 0; }
  };
  useEffect(() => {
    const outside = (event: Event) => { if (!root.current?.contains(event.target as Node)) stop(); };
    document.addEventListener('pointerdown', outside, true);
    return () => { document.removeEventListener('pointerdown', outside, true); stop(); };
  }, []);
  const play = async (url: string) => {
    stop(); speechService.stop();
    if (!url) { setStatus('Sample unavailable; no replacement voice was played.'); return; }
    const audio = new Audio(url); player.current = audio;
    audio.onended = () => { if (player.current === audio) setStatus('Playback completed. Please judge pronunciation and confirm sound yourself.'); };
    audio.onerror = () => { if (player.current === audio) setStatus('Audio decoding or playback failed.'); };
    try { await audio.play(); if (player.current === audio) setStatus('Playing local WAV. Physical sound and naturalness require your listening.'); }
    catch { if (player.current === audio) setStatus('Playback could not start. Try again after checking the speaker output.'); }
  };
  return <div ref={root} className="my-3 rounded-lg border border-cyan-400/40 bg-slate-950 p-3 space-y-2">
    {baseline.length === 0 && <p role="status" className="text-xs text-amber-200">Listening recordings are not included in this source export. Generate and review local samples before comparison; no audio or latency result is claimed.</p>}
    <section data-inaya-comparison className="space-y-2">
      <h3 className="text-sm text-cyan-200">Inaya pronunciation comparison</h3>
      <p className="text-xs text-slate-300">Both recordings use original Inaya. Listen to “AI” in “Hello Aarav, आज हम AI की बात करेंगे।” Only the spacing of those two letters changes.</p>
      <div className="flex flex-wrap gap-2 text-xs">
        <button type="button" className="rounded bg-indigo-900 px-3 py-2" disabled={!originalCapture} onClick={() => void play(originalCapture)}>Play A · AI</button>
        <button type="button" className="rounded bg-indigo-900 px-3 py-2" disabled={!candidateCapture} onClick={() => void play(candidateCapture)}>Play B · A I</button>
        <button type="button" className="rounded border border-pink-400 px-3 py-2" onClick={() => { stop(); setStatus('Stopped.'); }}>Stop recording</button>
      </div>
      <p role="status" className="text-xs text-amber-200">{status}</p>
    </section>
    <details><summary className="cursor-pointer text-xs text-slate-300">Earlier bilingual listening comparison</summary>
    <p className="text-xs text-slate-300">A: original Inaya engine. B: experimental Kokoro hf_beta, one speaker style for both languages. B is a different identity from Inaya. English and Hindi phonemes are combined before synthesis; no Windows voice is mixed in. Saved voice settings stay unchanged.</p>
    <label className="block text-xs">Comparison sample
      <select aria-label="Bilingual comparison sample" value={selected} onChange={e => { stop(); setSelected(e.target.value); }} className="block w-full bg-slate-900 p-2">
        {baseline.map(row => <option key={row.id} value={row.id}>{row.id} · {row.text.slice(0, 64)}</option>)}
      </select>
    </label>
    {[baseline.find(r => r.id === selected), candidate.find(r => r.id === selected), raw.find(r => r.id === selected)].map((row, index) => row && <div key={row.engine} className="border border-slate-700 p-2 space-y-1 text-xs">
      <p>{index === 0 ? 'A · Inaya · native normalizer' : index === 1 ? 'B · Kokoro hf_beta · bilingual phonemes' : 'C · Inaya · normalization disabled'} · one engine</p>
      <p>{row.text}</p>
      <button type="button" className="rounded bg-indigo-900 px-3 py-2" onClick={() => void play(wavs[row.file])}>Play {index === 0 ? 'A · Inaya original' : index === 1 ? 'B · bilingual candidate' : 'C · Inaya without normalizer'}</button>
      <p>{(row.durationMs / 1000).toFixed(2)}s audio · {row.synthesisMs}ms synthesis · {row.firstAudioMs}ms first generated audio · 24 kHz PCM16</p>
      <p>First generated audio is not first audible speech. These are pre-generated listening files; playback does not measure live latency.</p>
      <details><summary>Exact engine input and language processing</summary><pre className="whitespace-pre-wrap break-words">{row.engineText}</pre><pre className="whitespace-pre-wrap break-words">{JSON.stringify(row.routes, null, 2)}</pre></details>
    </div>)}
    <button type="button" onClick={() => { stop(); setStatus('Stopped.'); }} className="rounded border border-pink-400 px-3 py-2 text-xs">Stop comparison</button>
    </details>
  </div>;
}
