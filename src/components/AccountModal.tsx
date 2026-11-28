import React, { useEffect, useState } from 'react';
import { AlertCircle, Cloud, LoaderCircle, LockKeyhole, LogOut, RefreshCw, UserRound, X } from 'lucide-react';
import type { CloudSession } from '../services/supabaseClient';
import type { CloudStateRecord } from '../services/cloudSyncService';

export type CloudSyncStatus = 'loading' | 'consent' | 'ready' | 'local-only' | 'conflict' | 'error';

interface AccountModalProps {
  isOpen: boolean;
  forced?: boolean;
  configurationError?: string;
  signUpEnabled: boolean;
  session: CloudSession | null;
  passwordRecovery: boolean;
  status: CloudSyncStatus;
  statusMessage: string;
  cloudRecord: CloudStateRecord | null;
  localMessageCount: number;
  localMemoryCount: number;
  lastSyncedAt: string | null;
  onClose: () => void;
  onSignIn: (email: string, password: string) => Promise<void>;
  onSignUp: (email: string, password: string) => Promise<boolean>;
  onResetPassword: (email: string) => Promise<void>;
  onUpdatePassword: (password: string) => Promise<void>;
  onSignOut: () => Promise<void>;
  onUseCloudData: () => Promise<void>;
  onUploadLocalData: () => Promise<void>;
  onReplaceCloudData: () => Promise<void>;
  onResolveWithCloud: () => Promise<void>;
  onResolveWithThisDevice: () => Promise<void>;
  onSyncNow: () => Promise<void>;
  onContinueLocalOnly: () => Promise<void>;
  onSetupSync: () => Promise<void>;
  onRetry: () => Promise<void>;
  onStopSync: () => Promise<void>;
}

type FormMode = 'sign-in' | 'sign-up' | 'reset' | 'update-password';

function friendlyAuthError(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  if (/invalid login credentials/i.test(message)) return 'Email or password was not recognized.';
  if (/password should be at least/i.test(message)) return 'Choose a longer password that meets the account security rules.';
  if (/email not confirmed/i.test(message)) return 'Confirm your email from the link the account service sent, then sign in.';
  return message || 'LUNA could not complete that account request. Try again in a moment.';
}

export const AccountModal: React.FC<AccountModalProps> = ({
  isOpen,
  forced = false,
  configurationError = '',
  signUpEnabled,
  session,
  passwordRecovery,
  status,
  statusMessage,
  cloudRecord,
  localMessageCount,
  localMemoryCount,
  lastSyncedAt,
  onClose,
  onSignIn,
  onSignUp,
  onResetPassword,
  onUpdatePassword,
  onSignOut,
  onUseCloudData,
  onUploadLocalData,
  onReplaceCloudData,
  onResolveWithCloud,
  onResolveWithThisDevice,
  onSyncNow,
  onContinueLocalOnly,
  onSetupSync,
  onRetry,
  onStopSync,
}) => {
  const [formMode, setFormMode] = useState<FormMode>('sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState('');
  const busy = working || status === 'loading';

  useEffect(() => {
    if (passwordRecovery) setFormMode('update-password');
  }, [passwordRecovery]);

  if (!isOpen) return null;

  const run = async (action: () => Promise<void>) => {
    setWorking(true);
    setNotice('');
    try {
      await action();
    } catch (error) {
      setNotice(friendlyAuthError(error));
    } finally {
      setWorking(false);
    }
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const cleanEmail = email.trim();
    if (!cleanEmail && !['update-password'].includes(formMode)) return;
    if (formMode !== 'reset' && !password) return;
    void run(async () => {
      if (formMode === 'update-password') {
        await onUpdatePassword(password);
        setPassword('');
        setNotice('Your LUNA account password has been updated.');
      } else if (formMode === 'sign-up') {
        const needsConfirmation = await onSignUp(cleanEmail, password);
        setNotice(needsConfirmation ? 'Check your email for the confirmation link, then sign in here.' : 'Your LUNA account is ready.');
        setFormMode('sign-in');
        setPassword('');
      } else if (formMode === 'reset') {
        await onResetPassword(cleanEmail);
        setNotice('If the account can receive a reset email, the provider has sent one.');
        setFormMode('sign-in');
      } else {
        await onSignIn(cleanEmail, password);
        setPassword('');
      }
    });
  };

  const runCloudAction = (action: () => Promise<void>) => void run(action);
  const panelTitle = configurationError ? 'CLOUD SETUP NEEDED' : session ? 'LUNA ACCOUNT' : 'SIGN IN TO LUNA';

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-5 bg-black/85 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="luna-account-title">
      <div className="luna-modal-panel relative w-full max-w-lg hud-glass rounded-2xl border border-cyan-500/40 p-5 sm:p-6 flex flex-col shadow-2xl overflow-y-auto">
        {!forced && (
          <button onClick={onClose} type="button" aria-label="Close account panel" className="absolute top-4 right-4 p-1 text-slate-400 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        )}
        <div className="flex items-center gap-3 mb-5 pr-8">
          <div className="p-2 rounded-lg bg-cyan-950/70 border border-cyan-400/40"><UserRound className="w-5 h-5 text-cyan-200" /></div>
          <div>
            <h2 id="luna-account-title" className="text-base font-hud font-bold text-white">{panelTitle}</h2>
            <p className="text-xs text-slate-400">Private account data across your devices</p>
          </div>
        </div>

        {configurationError ? (
          <div className="p-4 rounded-xl bg-amber-950/40 border border-amber-500/30 text-sm text-amber-100 space-y-2">
            <p>{configurationError}</p>
            <p className="text-xs text-amber-200/80">Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY before building. The publishable key is intended for browser use; never put a database password or Supabase secret key in either variable.</p>
          </div>
        ) : !session || passwordRecovery ? (
          <>
            <p className="text-xs text-slate-300 mb-4">{passwordRecovery ? 'Choose a new password for your LUNA account.' : "Sign in to use LUNA's online AI and, when you choose, sync conversations, approved memories and preferences. Your password is sent directly to the account provider over HTTPS."}</p>
            <form onSubmit={handleSubmit} className="space-y-3">
              {!passwordRecovery && <label className="block text-xs text-slate-300">Email
                <input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 text-sm text-white outline-none focus:border-cyan-400" />
              </label>}
              {formMode !== 'reset' && (
                <label className="block text-xs text-slate-300">Password
                  <input type="password" autoComplete={formMode === 'sign-in' ? 'current-password' : 'new-password'} required minLength={formMode === 'sign-up' || formMode === 'update-password' ? 12 : undefined} value={password} onChange={(event) => setPassword(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 text-sm text-white outline-none focus:border-cyan-400" />
                </label>
              )}
              <button disabled={busy} type="submit" className="w-full inline-flex justify-center items-center gap-2 rounded-lg bg-cyan-700 hover:bg-cyan-600 disabled:opacity-50 px-4 py-2.5 text-sm font-semibold text-white">
                {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <LockKeyhole className="w-4 h-4" />}
                {formMode === 'sign-up' ? 'Create account' : formMode === 'reset' ? 'Send reset email' : formMode === 'update-password' ? 'Save new password' : 'Sign in'}
              </button>
            </form>
            <div className="flex flex-wrap justify-center gap-x-4 gap-y-2 mt-4 text-xs text-cyan-200">
              {formMode !== 'sign-in' && <button type="button" onClick={() => setFormMode('sign-in')} className="hover:underline">Back to sign in</button>}
              {formMode === 'sign-in' && !passwordRecovery && <>
                {signUpEnabled
                  ? <button type="button" onClick={() => setFormMode('sign-up')} className="hover:underline">Create an account</button>
                  : <span className="text-slate-500">New accounts are disabled for this deployment.</span>}
                <button type="button" onClick={() => setFormMode('reset')} className="hover:underline">Forgot password?</button>
              </>}
            </div>
          </>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-950/60 border border-slate-700">
              <div className="min-w-0"><p className="text-[10px] text-slate-500">SIGNED IN AS</p><p className="text-sm text-white truncate">{session.user.email || 'LUNA account'}</p></div>
              <button type="button" disabled={busy} onClick={() => runCloudAction(onSignOut)} className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white disabled:opacity-50"><LogOut className="w-3.5 h-3.5" /> Sign out</button>
            </div>

            {status === 'loading' && <p role="status" className="text-sm text-cyan-200 inline-flex items-center gap-2"><LoaderCircle className="w-4 h-4 animate-spin" /> Checking your account's cloud data…</p>}

            {status === 'consent' && (
              <div className="space-y-3">
                <div className="p-3 rounded-xl bg-cyan-950/30 border border-cyan-500/25 text-xs text-slate-200">
                  <p className="font-semibold text-cyan-100">Choose what to do on this device</p>
                  <p className="mt-1">This browser currently has {localMessageCount} chat messages and {localMemoryCount} memories. Nothing is uploaded until you choose an option below. A local backup is saved before cloud data replaces this browser's copy.</p>
                </div>
                {cloudRecord ? (
                  <>
                    <button disabled={busy} onClick={() => runCloudAction(onUseCloudData)} type="button" className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-cyan-800 hover:bg-cyan-700 disabled:opacity-50 px-3 py-2.5 text-sm text-white"><Cloud className="w-4 h-4" /> Use account data on this device</button>
                    <button disabled={busy} onClick={() => runCloudAction(onReplaceCloudData)} type="button" className="w-full rounded-lg border border-amber-500/50 bg-amber-950/30 hover:bg-amber-900/40 disabled:opacity-50 px-3 py-2.5 text-sm text-amber-100">Replace the account copy with this device's data</button>
                    <p className="text-[11px] text-slate-500">Replace uploads this device's chat, memories and settings, overwriting the account copy. It is version-checked to avoid overwriting newer changes from another device.</p>
                  </>
                ) : (
                  <button disabled={busy} onClick={() => runCloudAction(onUploadLocalData)} type="button" className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-cyan-800 hover:bg-cyan-700 disabled:opacity-50 px-3 py-2.5 text-sm text-white"><Cloud className="w-4 h-4" /> Upload this device's data and enable sync</button>
                )}
                <button disabled={busy} onClick={() => runCloudAction(onContinueLocalOnly)} type="button" className="w-full rounded-lg border border-slate-700 hover:bg-slate-800 disabled:opacity-50 px-3 py-2.5 text-xs text-slate-300">Keep data on this device only (no upload)</button>
                <p className="text-[11px] text-slate-500">Online AI still uses your signed-in account, but this device’s history and memories stay in this browser until you enable sync.</p>
              </div>
            )}

            {status === 'conflict' && (
              <div className="space-y-3 p-3 rounded-xl bg-amber-950/30 border border-amber-500/30">
                <p className="text-sm text-amber-100">This account changed on another device. Choose which copy to keep; LUNA has paused uploads to prevent an automatic overwrite.</p>
                <button disabled={busy} onClick={() => runCloudAction(onResolveWithCloud)} type="button" className="w-full rounded-lg bg-cyan-800 hover:bg-cyan-700 disabled:opacity-50 px-3 py-2 text-sm text-white">Use the latest account copy here</button>
                <button disabled={busy} onClick={() => runCloudAction(onResolveWithThisDevice)} type="button" className="w-full rounded-lg border border-amber-500/50 hover:bg-amber-900/40 disabled:opacity-50 px-3 py-2 text-sm text-amber-100">Replace the account copy with this device</button>
              </div>
            )}

            {status === 'ready' && (
              <div className="p-3 rounded-xl bg-emerald-950/25 border border-emerald-500/25 space-y-3">
                <p className="text-sm text-emerald-100">Cloud sync is enabled on this device. Changes save automatically when online.</p>
                <p className="text-[11px] text-slate-400">Last synced: {lastSyncedAt ? new Date(lastSyncedAt).toLocaleString() : 'Not synced yet'} · Account revision {cloudRecord?.revision ?? '—'}</p>
                <button disabled={busy} onClick={() => runCloudAction(onSyncNow)} type="button" className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/35 px-3 py-2 text-xs text-emerald-100 hover:bg-emerald-900/30 disabled:opacity-50"><RefreshCw className="w-3.5 h-3.5" /> Sync now</button>
                <button disabled={busy} onClick={() => runCloudAction(onStopSync)} type="button" className="ml-2 rounded-lg border border-slate-600 px-3 py-2 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-50">Stop syncing on this device</button>
              </div>
            )}

            {status === 'local-only' && (
              <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-700 space-y-3">
                <p className="text-sm text-slate-200">This device is signed in, but its chat and memories remain local. No data is being uploaded.</p>
                <button disabled={busy} onClick={() => runCloudAction(onSetupSync)} type="button" className="inline-flex items-center gap-2 rounded-lg border border-cyan-500/35 px-3 py-2 text-xs text-cyan-100 hover:bg-cyan-900/30 disabled:opacity-50"><Cloud className="w-3.5 h-3.5" /> Set up cloud sync</button>
              </div>
            )}

            {status === 'error' && (
              <div role="alert" className="p-3 rounded-xl bg-rose-950/30 border border-rose-500/30 text-sm text-rose-100 space-y-3"><p className="inline-flex items-start gap-2"><AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />{statusMessage || 'Cloud sync needs attention.'}</p><button disabled={busy} onClick={() => runCloudAction(onRetry)} type="button" className="rounded-lg border border-rose-400/40 px-3 py-2 text-xs hover:bg-rose-900/40 disabled:opacity-50">Retry cloud check</button><button disabled={busy} onClick={() => runCloudAction(onContinueLocalOnly)} type="button" className="ml-2 rounded-lg border border-slate-600 px-3 py-2 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-50">Continue without sync</button></div>
            )}
            {statusMessage && status !== 'error' && <p role="status" className="text-xs text-cyan-100">{statusMessage}</p>}
          </div>
        )}

        {notice && <p role="status" className="mt-4 p-3 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200">{notice}</p>}
        {statusMessage && !session && <p role="status" className="mt-3 text-xs text-amber-200">{statusMessage}</p>}
      </div>
    </div>
  );
};
