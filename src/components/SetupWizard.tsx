import React, { useEffect, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Heart, ShieldCheck, Sparkles, Volume2 } from 'lucide-react';
import { ProviderCredentialsPanel } from './ProviderCredentialsPanel';
import { speechService } from '../services/speechService';

type Props = {
  onComplete: () => Promise<void>;
  onCloseForRecovery?: () => void;
};

const sampleText = {
  English: 'Hey! I am LUNA. It is lovely to meet you. How is your day going?',
  Hindi: 'नमस्ते! मैं लूना हूँ। आज तुम्हारा दिन कैसा चल रहा है?',
};

export const SetupWizard: React.FC<Props> = ({ onComplete, onCloseForRecovery }) => {
  const [step, setStep] = useState(0);
  const [summary, setSummary] = useState<LunaCredentialSummary | null>(null);
  const [connectionOkay, setConnectionOkay] = useState(false);
  const [connectionMessage, setConnectionMessage] = useState('');
  const [voiceMessage, setVoiceMessage] = useState('');
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (window.lunaDesktop?.isDesktop) {
      void window.lunaDesktop.credentials.getSummary().then(setSummary).catch((caught) => setError(caught instanceof Error ? caught.message : 'Could not read LUNA settings.'));
    } else {
      void fetch('/api/setup-status', { cache: 'no-store' }).then((response) => response.json()).then((state) => setSummary({
        desktop: false, geminiKeys: [], elevenLabsKeys: [], hasGeminiKey: Boolean(state.hasGeminiKey),
        hasElevenLabsKey: Boolean(state.hasElevenLabsKey), hasElevenLabsVoiceId: Boolean(state.hasElevenLabsVoiceId),
        elevenLabsModel: 'eleven_v4_turbo', preferredTtsProvider: 'auto', fallbackTtsProvider: 'gemini',
        setupComplete: Boolean(state.setupComplete),
      })).catch(() => setError('LUNA could not reach its backend. Reconnect and retry setup.'));
    }
  }, []);

  const verifiedGemini = Boolean(summary?.geminiKeys.some((row) => row.status === 'verified'));
  const canContinueGemini = summary?.desktop ? verifiedGemini : connectionOkay;

  const checkGemini = async () => {
    setError(''); setConnectionOkay(false); setConnectionMessage('Checking Gemini…');
    try {
      if (window.lunaDesktop?.isDesktop) {
        const current = summary || await window.lunaDesktop.credentials.getSummary();
        if (!current.geminiKeys.length) throw new Error('Add a Gemini key first.');
        let latest = current;
        let verified = false;
        let lastMessage = 'No Gemini key was verified.';
        for (const key of current.geminiKeys) {
          const result = await window.lunaDesktop.credentials.testGeminiKey(key.id);
          latest = result.summary;
          lastMessage = result.message;
          if (result.status === 'verified') { verified = true; break; }
        }
        setSummary(latest);
        setConnectionOkay(verified);
        setConnectionMessage(verified ? lastMessage : `None of the configured Gemini keys passed verification. ${lastMessage}`);
      } else {
        const response = await fetch('/api/health?refresh=1', { cache: 'no-store', signal: AbortSignal.timeout(12000) });
        const health = await response.json();
        const okay = response.ok && health.hasApiKey === true && health.geminiReachable === true;
        setConnectionOkay(okay);
        setConnectionMessage(okay ? 'Gemini is reachable from the configured LUNA server.' : 'The server has a Gemini key, but Gemini did not confirm a reachable model. Check the server configuration and try again.');
      }
    } catch (caught) {
      setConnectionMessage(''); setError(caught instanceof Error ? caught.message : 'LUNA could not verify Gemini right now.');
    }
  };

  const testVoice = (language: keyof typeof sampleText) => {
    setVoiceBusy(true); setVoiceMessage(`Preparing ${language} voice preview…`);
    const engineUsed = { value: '' };
    // This is a user-triggered, short preview through the real selected provider.
    // It never reads or uploads the private reference voice recording.
    speechService.speak(sampleText[language], {
      engine: 'auto', fallbackEngine: 'gemini',
      onEngineUsed: (engine, reason) => {
        engineUsed.value = engine;
        setVoiceMessage(`${engine === 'elevenlabs' ? 'ElevenLabs' : engine === 'gemini' ? 'Gemini TTS' : 'Browser speech'} produced the ${language} preview${reason ? ` · ${reason}` : ''}. Listen and confirm the sound.`);
      },
      onStart: () => setVoiceMessage((current) => current || `${language} preview is playing. Please listen to confirm.`),
      onEnd: () => { setVoiceBusy(false); if (!engineUsed.value) setVoiceMessage('The preview finished, but LUNA could not confirm which voice provider produced it.'); },
      onError: (info) => { setVoiceBusy(false); setVoiceMessage(`Voice preview failed: ${info.message}`); },
    });
  };

  const testLocalHindiVoice = (engine: 'kokoro' | 'indus-inaya') => {
    const bridge = engine === 'indus-inaya' ? window.lunaDesktop?.indus : window.lunaDesktop?.kokoro;
    if (!bridge) {
      setVoiceMessage(`${engine === 'indus-inaya' ? 'Inaya' : 'Kokoro'} local speech is available only in the LUNA Windows source-development app.`);
      return;
    }
    const name = engine === 'indus-inaya' ? 'Inaya' : 'Kokoro hf_beta';
    setVoiceBusy(true);
    setVoiceMessage(`Preparing the local ${name} preview. Gemini is not used.`);
    void speechService.speak('नमस्ते! मैं लूना हूँ। आज आपका दिन कैसा रहा?', {
      engine: 'offline',
      fallbackEngine: 'offline',
      localHindiEngine: engine,
      onEngineUsed: (used) => setVoiceMessage(used === 'indus' || used === 'kokoro'
        ? `${name} local audio is ready. Please listen to confirm sound.`
        : `${name} was unavailable; LUNA selected ${used}.`),
      onStart: () => setVoiceMessage(`${name} playback event started. Please confirm whether you hear sound.`),
      onEnd: () => { setVoiceBusy(false); setVoiceMessage(`${name} playback event finished. Physical speaker output still needs your confirmation.`); },
      onError: (info) => { setVoiceBusy(false); setVoiceMessage(`${name} preview failed: ${info.message}`); },
    });
  };

  const complete = async () => {
    setFinishing(true); setError('');
    try { await onComplete(); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Setup could not be saved.'); }
    finally { setFinishing(false); }
  };

  const steps = ['Welcome', 'AI provider', 'Voice', 'Ready'];
  return (
    <div className="fixed inset-0 z-[100] min-h-[100dvh] overflow-y-auto bg-[#030712] text-slate-100 hud-grid-bg p-3 sm:p-6 flex items-center justify-center">
      <section className="w-full max-w-2xl rounded-2xl border border-cyan-500/30 bg-slate-950/95 shadow-[0_0_60px_rgba(6,182,212,0.12)] overflow-hidden" aria-labelledby="luna-setup-title">
        <header className="p-5 sm:p-7 border-b border-cyan-500/20 bg-gradient-to-br from-cyan-950/40 via-slate-950 to-purple-950/30">
          <div className="flex items-center gap-3"><div className="w-11 h-11 rounded-xl border border-pink-400/40 bg-pink-950/50 flex items-center justify-center"><Heart className="w-5 h-5 text-pink-300" /></div><div><p className="text-[10px] font-code tracking-[0.25em] text-cyan-300">LUNA 2.0 · PERSONAL COMPANION</p><h1 id="luna-setup-title" className="text-lg sm:text-2xl font-hud font-bold text-white mt-1">WELCOME TO LUNA 2.0</h1></div></div>
          <p className="mt-4 text-sm text-slate-300">Let’s set up your personal AI companion.</p>
          <div className="grid grid-cols-4 gap-2 mt-5" aria-label="Setup progress">{steps.map((label, index) => <div key={label} className={`h-1.5 rounded-full ${index <= step ? 'bg-cyan-300' : 'bg-slate-800'}`} title={label} />)}</div>
          <p className="text-[10px] text-slate-500 mt-2">Step {step + 1} of 4 · {steps[step]}</p>
        </header>
        <div className="p-4 sm:p-7 space-y-4">
          {step === 0 && <div className="space-y-4"><div className="flex gap-3 rounded-xl border border-cyan-500/20 bg-cyan-950/20 p-4"><Sparkles className="w-5 h-5 text-cyan-200 shrink-0" /><div><h2 className="text-sm font-hud text-white">A quick, private setup</h2><p className="text-xs text-slate-300 mt-1">Gemini powers LUNA’s conversations. Voice setup is optional, and your existing personality, memories, chat history and voice assets stay in place.</p></div></div><div className="grid sm:grid-cols-2 gap-3"><div className="rounded-xl border border-purple-500/20 bg-slate-900/70 p-4"><h3 className="text-xs font-hud text-purple-200">AI PROVIDER</h3><p className="text-xs text-slate-400 mt-2">Your Gemini key must be accepted before chat opens. On Windows it is encrypted in this computer’s secure credential vault.</p></div><div className="rounded-xl border border-pink-500/20 bg-slate-900/70 p-4"><h3 className="text-xs font-hud text-pink-200">VOICE PROVIDER</h3><p className="text-xs text-slate-400 mt-2">Use Gemini TTS, an accessible existing Voice ID, or a voice available on this device. Voice setup never asks for a separate API key.</p></div></div>{window.lunaDesktop?.isDesktop && <div className="rounded-xl border border-emerald-500/20 bg-emerald-950/10 p-4"><h3 className="text-xs font-hud text-emerald-100">TRY LOCAL HINDI VOICES</h3><p className="mt-1 text-[11px] text-slate-400">These private previews work before Gemini setup and do not use cloud TTS.</p><div className="grid grid-cols-2 gap-2 mt-3"><button type="button" disabled={voiceBusy} onClick={() => testLocalHindiVoice('kokoro')} className="rounded-lg border border-pink-400/30 bg-pink-950/30 px-3 py-2 text-xs text-pink-100 disabled:opacity-40">Test Kokoro</button><button type="button" disabled={voiceBusy} onClick={() => testLocalHindiVoice('indus-inaya')} className="rounded-lg border border-indigo-400/30 bg-indigo-950/30 px-3 py-2 text-xs text-indigo-100 disabled:opacity-40">Test Inaya</button></div>{voiceMessage && <p className="mt-3 text-[11px] text-cyan-100" role="status" aria-live="polite">{voiceMessage}</p>}</div>}</div>}
          {step === 1 && <div className="space-y-4"><div><h2 className="text-base font-hud text-white">Connect LUNA’s AI brain</h2><p className="text-xs text-slate-400 mt-1">Add or check Gemini keys. Existing environment configuration is listed without asking you to enter it again.</p></div><ProviderCredentialsPanel compact onSummary={setSummary} showVoiceSettings={false} showElevenLabsKeyManagement={false} />{summary?.hasGeminiKey && <button type="button" onClick={() => void checkGemini()} className="w-full rounded-lg border border-cyan-400/40 bg-cyan-950/40 px-4 py-2.5 text-xs text-cyan-100">{connectionMessage.includes('Checking') ? 'Checking…' : 'Verify Gemini access'}</button>}{connectionMessage && <p role="status" aria-live="polite" className="text-xs text-cyan-100">{connectionMessage}</p>}</div>}
          {step === 2 && <div className="space-y-4"><div><h2 className="text-base font-hud text-white">Choose and test LUNA’s voice</h2><p className="text-xs text-slate-400 mt-1">Use the current Gemini voice, a configured Voice ID, or a voice already available on this device. A Voice ID is checked only by a real provider response; no extra voice API key is requested here.</p></div><ProviderCredentialsPanel compact onSummary={setSummary} showGeminiKeys={false} showElevenLabsKeyManagement={false} showVoiceSettings /><div className="rounded-xl border border-pink-500/20 bg-pink-950/10 p-3"><div className="flex items-center gap-2"><Volume2 className="w-4 h-4 text-pink-200" /><h3 className="text-xs font-hud text-pink-100">TEST THE CURRENT VOICE ROUTE</h3></div><div className="grid grid-cols-2 gap-2 mt-3">{(['English', 'Hindi'] as const).map((language) => <button key={language} type="button" onClick={() => testVoice(language)} disabled={voiceBusy} className="rounded-lg border border-pink-400/30 bg-pink-950/40 px-3 py-2 text-xs text-pink-100 disabled:opacity-40">Test {language}</button>)}</div>{voiceMessage && <p role="status" aria-live="polite" className="text-[11px] text-slate-200 mt-3">{voiceMessage}</p>}<p className="text-[10px] text-slate-500 mt-2">The preview sends only its sample sentence to the active speech provider. The private reference recording is never included.</p></div></div>}
          {step === 3 && <div className="text-center space-y-4 py-3"><div className="w-16 h-16 mx-auto rounded-full border border-emerald-400/40 bg-emerald-950/30 flex items-center justify-center"><Check className="w-8 h-8 text-emerald-200" /></div><h2 className="text-xl font-hud font-bold text-white">LUNA IS READY</h2><p className="text-sm text-slate-300">Gemini access is verified. Your current chat, memories, settings and selected voice remain available.</p><div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 text-left text-xs text-slate-300"><ShieldCheck className="w-4 h-4 inline mr-2 text-cyan-200" />Credentials are encrypted in the Windows app vault. In browser mode, credentials remain server-managed.</div></div>}
          {error && <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-950/40 p-3 text-xs text-rose-200">{error}</p>}
        </div>
        <footer className="px-4 pb-4 sm:px-7 sm:pb-6 flex flex-wrap items-center justify-between gap-2">
          <button type="button" onClick={() => step === 0 ? onCloseForRecovery?.() : setStep((current) => Math.max(0, current - 1))} disabled={step === 0 && !onCloseForRecovery} className="flex items-center gap-1 rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-300 disabled:opacity-0"><ChevronLeft className="w-4 h-4" />{step === 0 ? 'Back' : 'Previous'}</button>
          {step < 3 ? <button type="button" onClick={() => { if (step === 1 && !canContinueGemini) return; setStep((current) => current + 1); }} disabled={step === 1 && !canContinueGemini} className="flex items-center gap-1 rounded-lg bg-cyan-800 px-4 py-2 text-xs text-white disabled:opacity-40">{step === 1 && !canContinueGemini ? 'Verify Gemini first' : 'Continue'}<ChevronRight className="w-4 h-4" /></button> : <button type="button" onClick={() => void complete()} disabled={finishing || !canContinueGemini} className="rounded-lg bg-pink-700 px-5 py-2.5 text-xs font-semibold text-white disabled:opacity-40">{finishing ? 'Saving…' : 'Open LUNA chat'}</button>}
        </footer>
      </section>
    </div>
  );
};
