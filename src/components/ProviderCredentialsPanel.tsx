import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Plus, RefreshCw, Save, ShieldCheck, Trash2 } from 'lucide-react';
import { speechService } from '../services/speechService';

type Provider = 'gemini' | 'elevenlabs';
type Props = {
  compact?: boolean;
  onSummary?: (summary: LunaCredentialSummary) => void;
  showGeminiKeys?: boolean;
  showElevenLabsKeyManagement?: boolean;
  showVoiceSettings?: boolean;
  showVoiceTests?: boolean;
};

const statusLabel: Record<string, string> = {
  unverified: 'Not tested',
  verified: 'Verified for model access',
  invalid: 'Invalid · replace this key',
  attention: 'Needs attention',
  cooldown: 'Temporarily cooling down',
  'shared-limit': 'Provider-wide limit · LUNA did not rotate keys',
  'temporarily-unavailable': 'Temporarily unavailable',
  'environment-configured': 'Configured by local environment',
};

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'LUNA could not save that setting.';
}

export const ProviderCredentialsPanel: React.FC<Props> = ({
  compact = false,
  onSummary,
  showGeminiKeys = true,
  showElevenLabsKeyManagement = false,
  showVoiceSettings = true,
  showVoiceTests = true,
}) => {
  const [summary, setSummary] = useState<LunaCredentialSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [drafts, setDrafts] = useState<Record<Provider, string>>({ gemini: '', elevenlabs: '' });
  const [visible, setVisible] = useState<Record<Provider, boolean>>({ gemini: false, elevenlabs: false });
  const [replacing, setReplacing] = useState<{ provider: Provider; id: string } | null>(null);
  const [replaceDraft, setReplaceDraft] = useState('');
  const [voiceIdDraft, setVoiceIdDraft] = useState('');
  const [model, setModel] = useState<'eleven_v4' | 'eleven_v4_turbo' | 'eleven_flash_v2_5'>('eleven_v4_turbo');
  const [voiceTest, setVoiceTest] = useState('');
  const [voiceBusy, setVoiceBusy] = useState(false);

  const applySummary = (next: LunaCredentialSummary) => {
    setSummary(next);
    setModel(next.elevenLabsModel);
    onSummary?.(next);
  };

  const refresh = async () => {
    setError('');
    setLoading(true);
    try {
      if (window.lunaDesktop?.isDesktop) {
        applySummary(await window.lunaDesktop.credentials.getSummary());
      } else {
        const response = await fetch('/api/setup-status', { cache: 'no-store' });
        if (!response.ok) throw new Error('Could not check the server configuration.');
        const result = await response.json();
        applySummary({
          desktop: false,
          geminiKeys: [],
          elevenLabsKeys: [],
          hasGeminiKey: Boolean(result.hasGeminiKey),
          hasElevenLabsKey: Boolean(result.hasElevenLabsKey),
          hasElevenLabsVoiceId: Boolean(result.hasElevenLabsVoiceId),
          elevenLabsModel: 'eleven_v4_turbo',
          preferredTtsProvider: 'auto',
          fallbackTtsProvider: 'gemini',
          setupComplete: Boolean(result.setupComplete),
        });
      }
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void refresh(); }, []);

  const saveSummaryOperation = async (operation: () => Promise<LunaCredentialSummary>, success: string): Promise<boolean> => {
    setBusy('save'); setError(''); setNotice('');
    try {
      applySummary(await operation());
      speechService.resetProviderCooldowns();
      setNotice(success);
      return true;
    } catch (caught) {
      setError(errorText(caught));
      return false;
    } finally {
      setBusy('');
    }
  };

  const addKey = async (provider: Provider) => {
    const raw = drafts[provider].trim();
    if (!raw || !window.lunaDesktop) return;
    const saved = await saveSummaryOperation(() => window.lunaDesktop!.credentials.addKey(provider, raw), `${provider === 'gemini' ? 'Gemini' : 'ElevenLabs'} key encrypted and saved on this computer.`);
    if (saved) setDrafts((current) => ({ ...current, [provider]: '' }));
  };

  const replaceKey = async () => {
    if (!replacing || !window.lunaDesktop || !replaceDraft.trim()) return;
    const item = replacing;
    const saved = await saveSummaryOperation(() => window.lunaDesktop!.credentials.replaceKey(item.provider, item.id, replaceDraft.trim()), 'Saved key replaced securely.');
    if (saved) { setReplacing(null); setReplaceDraft(''); }
  };

  const removeKey = async (provider: Provider, id: string) => {
    if (!window.lunaDesktop) return;
    await saveSummaryOperation(() => window.lunaDesktop!.credentials.removeKey(provider, id), 'Key removed from LUNA’s encrypted local storage.');
  };

  const testGemini = async (id: string) => {
    if (!window.lunaDesktop) return;
    setBusy(`test:${id}`); setError(''); setNotice('Checking this key with Gemini…');
    try {
      const result = await window.lunaDesktop.credentials.testGeminiKey(id);
      applySummary(result.summary);
      setNotice(result.message);
    } catch (caught) {
      setNotice(''); setError(errorText(caught));
    } finally { setBusy(''); }
  };

  const saveVoice = async () => {
    if (!window.lunaDesktop) return;
    const saved = await saveSummaryOperation(() => window.lunaDesktop!.credentials.saveVoiceSettings({
      voiceId: voiceIdDraft.trim() || undefined,
      model,
    }), voiceIdDraft.trim() ? 'Voice settings saved. Test the voice below to verify provider access.' : 'Voice model saved. Existing Voice ID configuration was preserved.');
    if (saved) setVoiceIdDraft('');
  };

  const clearManagedVoice = async () => {
    if (!window.lunaDesktop) return;
    await saveSummaryOperation(() => window.lunaDesktop!.credentials.saveVoiceSettings({ clearManagedVoiceId: true, model }), 'The app-managed Voice ID was cleared. Any environment Voice ID remains unchanged.');
  };

  const testElevenLabs = (language: 'Hindi' | 'Hinglish' | 'English') => {
    const samples = {
      Hindi: 'नमस्ते! आज तुम्हारा दिन कैसा चल रहा है?',
      Hinglish: 'Hey, aaj ka mood kaisa hai? Kuch fun karein?',
      English: 'Hey, how is your day going? I am here whenever you want to talk.',
    };
    setVoiceBusy(true); setVoiceTest(`Sending a short ${language} sample to ElevenLabs…`);
    speechService.speak(samples[language], {
      engine: 'elevenlabs', modelId: model, strictProvider: true,
      onStart: () => setVoiceTest(`ElevenLabs ${language} audio began playing. Please confirm you can hear it.`),
      onEnd: () => setVoiceBusy(false),
      onError: (info) => { setVoiceBusy(false); setVoiceTest(`Voice test failed: ${info.message}`); },
      onEngineUsed: (engine) => {
        if (engine !== 'elevenlabs') setVoiceTest('The selected ElevenLabs voice was not used.');
      },
    });
  };

  const rowsFor = (provider: Provider) => provider === 'gemini' ? summary?.geminiKeys || [] : summary?.elevenLabsKeys || [];
  const renderKeys = (provider: Provider, heading: string, caption: string) => (
    <section className="rounded-xl border border-cyan-500/25 bg-slate-950/70 p-3 space-y-3" aria-label={`${heading} keys`}>
      <div className="flex items-start gap-2">
        <KeyRound className="w-4 h-4 text-cyan-300 mt-0.5" />
        <div><h4 className="text-xs font-hud text-cyan-100">{heading}</h4><p className="text-[10px] text-slate-400 mt-1">{caption}</p></div>
      </div>
      {!summary?.desktop ? (
        <p className="text-[11px] text-slate-300 rounded-lg bg-slate-900 p-2">Keys are managed by the LUNA server and cannot be securely entered from this browser. Ask the server administrator to configure them; LUNA never saves provider keys in browser storage.</p>
      ) : (
        <>
          {!rowsFor(provider).length && <p className="text-[11px] text-amber-200">No key configured yet.</p>}
          <ul className="space-y-2">
            {rowsFor(provider).map((row) => (
              <li key={`${provider}-${row.id}`} className="rounded-lg border border-slate-800 bg-slate-900/80 p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0"><p className="font-mono text-xs text-slate-200">{row.masked}</p><p className="text-[10px] text-slate-400 mt-1">{statusLabel[row.status] || row.status} · {row.source === 'environment' ? 'local environment' : 'encrypted on this computer'}</p></div>
                  <div className="flex gap-1.5">
                    {provider === 'gemini' && <button type="button" disabled={busy === `test:${row.id}`} onClick={() => void testGemini(row.id)} className="px-2 py-1 rounded border border-cyan-500/30 text-[10px] text-cyan-100 disabled:opacity-50">{busy === `test:${row.id}` ? 'Checking…' : 'Check'}</button>}
                    {row.source !== 'environment' && <>
                      <button type="button" onClick={() => { setReplacing({ provider, id: row.id }); setReplaceDraft(''); }} className="px-2 py-1 rounded border border-slate-700 text-[10px] text-slate-200">Replace</button>
                      <button type="button" aria-label={`Remove ${heading} key ${row.masked}`} onClick={() => void removeKey(provider, row.id)} className="p-1 rounded border border-rose-900/70 text-rose-200"><Trash2 className="w-3 h-3" /></button>
                    </>}
                  </div>
                </div>
                {replacing?.provider === provider && replacing.id === row.id && <div className="flex gap-2 mt-2"><input type="password" autoComplete="new-password" value={replaceDraft} onChange={(event) => setReplaceDraft(event.target.value)} aria-label="Replacement API key" placeholder="New key (not shown after saving)" className="min-w-0 flex-1 rounded bg-slate-950 border border-slate-700 px-2 py-1.5 text-xs" /><button type="button" onClick={() => void replaceKey()} className="px-2 rounded bg-cyan-900 text-xs">Save</button><button type="button" onClick={() => setReplacing(null)} className="px-2 rounded border border-slate-700 text-xs">Cancel</button></div>}
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <input aria-label={`New ${heading} API key`} type={visible[provider] ? 'text' : 'password'} autoComplete="new-password" value={drafts[provider]} onChange={(event) => setDrafts((current) => ({ ...current, [provider]: event.target.value }))} onKeyDown={(event) => { if (event.key === 'Enter') void addKey(provider); }} placeholder={`Enter a new ${provider === 'gemini' ? 'Gemini' : 'ElevenLabs'} API key`} className="min-w-0 flex-1 rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white" />
            <button type="button" aria-label={visible[provider] ? 'Hide key while entering' : 'Show key while entering'} onClick={() => setVisible((current) => ({ ...current, [provider]: !current[provider] }))} className="px-2 rounded-lg border border-slate-700 text-slate-300">{visible[provider] ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}</button>
            <button type="button" aria-label={`Add another ${provider === 'gemini' ? 'Gemini' : 'ElevenLabs'} API key`} title="Add another API key" onClick={() => void addKey(provider)} disabled={!drafts[provider].trim() || busy !== ''} className="px-2.5 rounded-lg border border-cyan-500/40 bg-cyan-950/60 text-cyan-100 disabled:opacity-40"><Plus className="w-4 h-4" /></button>
          </div>
          <p className="text-[10px] text-slate-500">{provider === 'gemini' ? 'Keys rotate only for a key-specific authentication or rate-limit failure. Shared project quota is not bypassed.' : 'This key stays in LUNA’s encrypted local vault. Account or plan limits are not bypassed by adding another key.'}</p>
        </>
      )}
    </section>
  );

  return (
    <div className={compact ? 'space-y-3' : 'space-y-4'}>
      <div className="flex items-center justify-between gap-3"><div><h3 className="text-sm font-hud text-white">Provider access</h3><p className="text-[10px] text-slate-400 mt-1">Saved keys stay out of the chat window and are never shown again in full.</p></div><button type="button" onClick={() => void refresh()} disabled={loading} aria-label="Refresh provider configuration" className="p-2 rounded-lg border border-slate-700 text-slate-300 disabled:opacity-40"><RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /></button></div>
      {(Object.values(drafts).some(Boolean) || replaceDraft || voiceIdDraft || (summary && model !== summary.elevenLabsModel)) && <p role="status" className="text-xs text-amber-200">Unsaved entries — use Add or Save below before closing Settings.</p>}
      {error && <p role="alert" className="text-xs text-rose-200 rounded-lg border border-rose-500/30 bg-rose-950/40 p-2">{error}</p>}
      {notice && <p role="status" aria-live="polite" className="text-xs text-emerald-200 rounded-lg border border-emerald-500/30 bg-emerald-950/30 p-2">{notice}</p>}
      {loading && !summary ? <p className="text-xs text-slate-400">Checking provider configuration…</p> : <>
        {summary?.desktop && !summary.secureStorageAvailable && <p role="alert" className="text-xs text-amber-200">Windows secure storage is unavailable. LUNA will not save new API keys until it becomes available.</p>}
        {showGeminiKeys && renderKeys('gemini', 'GEMINI · AI BRAIN', 'Add another key any time. Each saved key is masked after entry.')}
        {showElevenLabsKeyManagement && renderKeys('elevenlabs', 'ELEVENLABS · VOICE', 'This provider uses separate credentials. Account or plan limits are not bypassed by adding keys.')}
        {showVoiceSettings && <section className="rounded-xl border border-purple-500/25 bg-slate-950/70 p-3 space-y-3">
          <div className="flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-purple-300" /><div><h4 className="text-xs font-hud text-purple-100">Online voice configuration</h4><p className="text-[10px] text-slate-400 mt-1">A Voice ID works only when its provider account is already configured and grants access. This setup does not ask for a separate voice API key.</p></div></div>
          <label className="block text-[10px] text-slate-300" htmlFor="luna-eleven-voice-id">ElevenLabs Voice ID {summary?.hasElevenLabsVoiceId ? '· already configured' : '· optional'}</label>
          <input id="luna-eleven-voice-id" value={voiceIdDraft} onChange={(event) => setVoiceIdDraft(event.target.value)} disabled={!summary?.desktop} autoComplete="off" placeholder={summary?.hasElevenLabsVoiceId ? 'Enter a new ID to replace the configured one' : 'Paste your Voice ID'} className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white disabled:opacity-50" />
          <div className="flex flex-wrap items-center gap-2"><label htmlFor="luna-eleven-model" className="text-[10px] text-slate-400">Model</label><select id="luna-eleven-model" value={model} onChange={(event) => setModel(event.target.value as typeof model)} disabled={!summary?.desktop} className="rounded bg-slate-900 border border-slate-700 px-2 py-1.5 text-xs text-white"><option value="eleven_v4">v4 · expressive</option><option value="eleven_v4_turbo">v4 Turbo</option><option value="eleven_flash_v2_5">Flash v2.5</option></select><button type="button" onClick={() => void saveVoice()} disabled={!summary?.desktop || busy !== ''} className="ml-auto flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-purple-400/40 bg-purple-950/50 text-xs text-purple-100 disabled:opacity-40"><Save className="w-3.5 h-3.5" /> Save voice setup</button></div>
          {summary?.desktop && summary.hasElevenLabsVoiceId && <button type="button" onClick={() => void clearManagedVoice()} disabled={busy !== ''} className="text-[10px] text-rose-200 underline underline-offset-2 disabled:opacity-40">Clear app-managed Voice ID</button>}
          {showVoiceTests && <div className="grid grid-cols-3 gap-2">{(['English', 'Hindi', 'Hinglish'] as const).map((language) => <button key={language} type="button" disabled={voiceBusy || !summary?.hasElevenLabsKey || !summary?.hasElevenLabsVoiceId} onClick={() => testElevenLabs(language)} className="rounded-lg border border-cyan-500/30 bg-cyan-950/40 px-2 py-1.5 text-[10px] text-cyan-100 disabled:opacity-40">Test {language}</button>)}</div>}
          {voiceTest && <p role="status" aria-live="polite" className="text-[10px] text-amber-100">{voiceTest}</p>}
          {!summary?.desktop && <p className="text-[10px] text-slate-500">The selected browser can test server-configured ElevenLabs speech, but only the server administrator can change its secret credentials.</p>}
        </section>}
      </>}
    </div>
  );
};
