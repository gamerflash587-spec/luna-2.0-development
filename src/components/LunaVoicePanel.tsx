import React, { useEffect, useRef, useState } from 'react';
import type { UserProfile } from '../types';
import { speechService } from '../services/speechService';
import { getApiAuthHeaders } from '../services/supabaseClient';
import { selectedLunaVoice, selectedVoiceOptions } from '../utils/voiceSelection';
import { EMOTIONS, type LunaVoice, type VoiceEmotion } from '../utils/voiceDelivery';
import { ProviderCredentialsPanel } from './ProviderCredentialsPanel';

const choices = [
  { id: 'v1' as const, title: 'LUNA V1 — Gemini TTS', identity: 'Leda · original Gemini voice', info: 'Online · Project quota and billing limits · Natural-language delivery guidance' },
  { id: 'v2' as const, title: 'LUNA V2 — Inaya', identity: 'Inaya · your preferred voice', info: 'Local · No per-request cloud quota · Uses your PC’s CPU, RAM and storage' },
  { id: 'v3' as const, title: 'LUNA V3 — ElevenLabs v4', identity: 'Your selected ElevenLabs voice', info: 'Online · Account and Voice ID required · Credits or usage costs may apply' },
];
const samples = {
  Hindi: 'अरे वाह! आज का दिन अच्छा लग रहा है। बताओ, तुम कैसे हो?',
  English: "Hey! It's lovely to hear from you. How has your day been?",
  Hinglish: 'Hey, आज तुम्हारा दिन कैसा रहा? I am listening, आराम से बताओ।',
};

export function LunaVoicePanel({ profile, onUpdateProfile, onOpenProviderSetup }: { profile: UserProfile; onUpdateProfile: (value: Partial<UserProfile>) => void; onOpenProviderSetup?: () => void }) {
  const [status, setStatus] = useState<any>(null);
  const [local, setLocal] = useState<LunaIndusStatus | null>(null);
  const [language, setLanguage] = useState<keyof typeof samples>('Hindi');
  const [notice, setNotice] = useState('Not tested. Select a preview and listen.');
  const [playing, setPlaying] = useState<LunaVoice | null>(null);
  const [results, setResults] = useState<Partial<Record<LunaVoice, string>>>({});
  const generation = useRef(0);
  const mounted = useRef(false);
  const selected = selectedLunaVoice(profile);
  const refresh = async () => {
    try {
      const response = await fetch('/api/voice-status', { headers: await getApiAuthHeaders(), cache: 'no-store', signal: AbortSignal.timeout(5000) });
      const next = response.ok ? await response.json() : null;
      if (mounted.current) setStatus(next);
    } catch { if (mounted.current) setStatus(null); }
    try { const next = await window.lunaDesktop?.indus.getStatus() || null; if (mounted.current) setLocal(next); } catch { if (mounted.current) setLocal(null); }
  };
  useEffect(() => { mounted.current = true; void refresh(); return () => { mounted.current = false; generation.current++; speechService.stop(); }; }, []);
  function stop() { generation.current++; speechService.stop(); setPlaying(null); setNotice('Stopped. Pending audio was cancelled.'); }
  function preview(voice: LunaVoice) {
    stop();
    const run = ++generation.current;
    const start = performance.now();
    let failed = false;
    setPlaying(voice); setNotice('Generating…');
    void speechService.speak(samples[language], {
      ...selectedVoiceOptions(profile, voice),
      onStart: () => { if (run === generation.current) setNotice(`Playing ${voice.toUpperCase()} · first playback event ${Math.round(performance.now() - start)} ms. Please listen.`); },
      onError: info => { if (run !== generation.current) return; failed = true; setNotice(`Failed: ${info.message}`); setResults(r => ({ ...r, [voice]: info.message })); },
      onEnd: () => { if (run !== generation.current) return; setPlaying(null); if (!failed) { setNotice('Completed playback events. Confirm sound and quality by listening.'); setResults(r => ({ ...r, [voice]: `${language}: generation and playback events completed; physical sound needs your confirmation.` })); } void refresh(); },
    });
  }
  return <section data-luna-voice-selector className="voice-panel space-y-4">
    <h3 className="sr-only">Select LUNA Voice</h3>
    <p className="text-xs text-slate-300">One voice for Chat, Talk and Read Aloud. Automatic fallback is off.</p>
    <div className="voice-choice-grid">
      {choices.map(choice => {
        const ready = choice.id === 'v2' ? Boolean(local?.available) : choice.id === 'v1' ? Boolean(status?.hasApiKey) : Boolean(status?.elevenLabs?.configured);
        const consent = choice.id === 'v2' || Boolean(profile.cloudVoiceConsent?.[choice.id]);
        return <article key={choice.id} data-voice-card={choice.id} className={`voice-choice rounded-xl p-3 border space-y-3 ${selected === choice.id ? 'border-cyan-400 bg-cyan-950/40' : 'border-slate-700 bg-slate-950'}`}>
          <h4 className="text-sm font-semibold text-white">{choice.title}</h4><p className="text-xs text-purple-200">{choice.identity}</p>
          <p className="text-xs text-slate-300">{choice.info}</p>
          <p className="text-xs text-amber-200">{choice.id === 'v2' ? ready ? `Local engine available` : 'Local runtime unavailable' : ready ? 'Configured · Live access not verified' : status ? 'Needs setup' : 'Backend unavailable or checking'}{choice.id !== 'v2' && ' · Quota details unavailable'}</p>
          {choice.id !== 'v2' && <label className="flex items-start gap-2 text-xs text-amber-100"><input type="checkbox" checked={consent} onChange={e => { stop(); onUpdateProfile({ cloudVoiceConsent: { ...profile.cloudVoiceConsent, [choice.id]: e.target.checked } }); }} />Allow this online voice for previews and spoken replies. Requests use quota and may incur charges.</label>}
          <div className="flex flex-wrap gap-2"><button type="button" aria-pressed={selected === choice.id} onClick={() => { stop(); onUpdateProfile({ lunaVoice: choice.id }); }} className="border border-cyan-500/50 rounded px-3 py-2 text-xs text-cyan-100">{selected === choice.id ? 'Selected' : 'Select'}</button>
            <button type="button" onClick={() => preview(choice.id)} disabled={!ready || !consent || playing !== null} className="border border-purple-400/50 rounded px-3 py-2 text-xs text-purple-100 disabled:opacity-40">Preview {choice.id.toUpperCase()}</button></div>
          {results[choice.id] && <p className="text-xs text-slate-300">{results[choice.id]}</p>}
        </article>;
      })}
    </div>
    <label className="block text-xs text-slate-300">Preview language
      <select aria-label="Preview language" value={language} onChange={e => { stop(); setLanguage(e.target.value as keyof typeof samples); }} className="ml-2 bg-slate-950 border border-slate-600 rounded p-2">{Object.keys(samples).map(l => <option key={l}>{l}</option>)}</select>
    </label>
    <p className="text-sm text-cyan-100">{samples[language]}</p>
    <div className="flex gap-3 items-center"><button type="button" onClick={stop} className="border border-pink-500 rounded px-3 py-2 text-xs text-pink-200">Stop Speaking</button><button type="button" onClick={() => { speechService.resetProviderCooldowns(); void refresh(); }} className="text-xs text-cyan-200">Recheck after repairing setup</button></div>
    <p role="status" aria-live="polite" className="text-xs text-cyan-100">{notice}</p>
    <div className="border-t border-slate-700 pt-3 space-y-2"><h4 className="text-sm text-purple-200">Speech delivery</h4>
      {selected === 'v2' ? <p className="text-xs text-amber-200">Inaya uses wording and punctuation only. No native emotion tags, pitch effects or emotion sliders. Hindi is owner-preferred; English and Hinglish pronunciation remain model limitations.</p> : <label className="text-xs text-slate-300">Delivery intention <select aria-label="Delivery intention" value={profile.voiceEmotion || 'auto'} onChange={e => onUpdateProfile({ voiceEmotion: e.target.value as VoiceEmotion })} className="ml-2 rounded bg-slate-950 p-2 border border-slate-600">{EMOTIONS.map(e => <option key={e}>{e}</option>)}</select><p className="mt-2">{selected === 'v1' ? 'Gemini receives natural-language style guidance.' : 'v4 receives documented tags for supported emotional directions and brief laughter; unmapped intentions rely on wording.'} Acoustic expression and Hindi/English/Hinglish quality need live listening; not all intentions are controllable.</p></label>}
      <p className="text-xs text-slate-400">Pace and pitch stay at the approved Inaya/model settings. No pronunciation substitutions were promoted. These are separate speakers, not clones of one voice.</p>
      {local && <details><summary className="text-xs text-slate-400">Local runtime details</summary><p className="text-xs text-slate-400">Local runtime: {local.state} · startup {local.startupMs ?? 'unmeasured'} ms · first chunk {local.firstAudioMs ?? 'unmeasured'} ms · synthesis {local.lastGenerationMs ?? 'unmeasured'} ms</p></details>}
    </div>
    {onOpenProviderSetup ? <button className="luna-button" type="button" onClick={onOpenProviderSetup}>Manage provider keys & Voice ID</button> : <details><summary className="cursor-pointer text-sm text-cyan-200">Provider setup · secure keys and Voice ID</summary><div className="mt-3"><ProviderCredentialsPanel compact showElevenLabsKeyManagement showVoiceTests={false} onSummary={() => { speechService.resetProviderCooldowns(); void refresh(); }} /><p className="text-xs text-slate-400 mt-2">V3 always requests eleven_v4 using your saved Voice ID; it does not replace that ID. Legacy model preferences remain stored. Keys stay in the existing encrypted desktop vault or backend configuration.</p></div></details>}
  </section>;
}
