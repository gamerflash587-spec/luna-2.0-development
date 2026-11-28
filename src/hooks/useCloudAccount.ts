import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import type { SyncedLunaState, CloudStateRecord } from '../services/cloudSyncService';
import { CloudSyncError, createCloudState, loadCloudState, normalizeSyncedState, replaceCloudState, resolveSyncRetryDecision, validateSyncedState } from '../services/cloudSyncService';
import {
  cloudConfigurationError,
  cloudConfigured,
  getCloudSession,
  signInWithPassword,
  signOutCloudAccount,
  signUpWithPassword,
  sendPasswordReset,
  updateAccountPassword,
  supabase,
} from '../services/supabaseClient';

const ACTIVE_USER_KEY = 'luna_device_account_user_v1';
const syncConsentKey = (userId: string) => `luna_cloud_sync_enabled_v1_${userId}`;
const localOnlyKey = (userId: string) => `luna_local_only_user_v1_${userId}`;
const backupKey = (userId: string) => `luna_local_backup_before_cloud_v1_${userId}`;
const accountLocalKey = (userId: string) => `luna_account_local_copy_v1_${userId}`;

function readAccountLocalCopy(userId: string): SyncedLunaState | null {
  try {
    const raw = localStorage.getItem(accountLocalKey(userId));
    return raw ? normalizeSyncedState(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function saveAccountLocalCopy(userId: string, state: SyncedLunaState): void {
  try {
    localStorage.setItem(accountLocalKey(userId), JSON.stringify(state));
  } catch {
    // The normal LUNA local storage keys remain available if an account backup is too large.
  }
}

export function resolveLocalAccountSelection(previousOwner: string | null, requestedUserId: string, savedCopyExists: boolean): 'restore-account-copy' | 'reset-other-account' | 'keep-unclaimed-local' {
  if (previousOwner && previousOwner !== requestedUserId) {
    return savedCopyExists ? 'restore-account-copy' : 'reset-other-account';
  }
  return savedCopyExists ? 'restore-account-copy' : 'keep-unclaimed-local';
}

export type AccountDataStatus = 'loading' | 'consent' | 'ready' | 'local-only' | 'conflict' | 'error';

interface UseCloudAccountOptions {
  localState: SyncedLunaState;
  applyState: (state: SyncedLunaState) => void;
  resetState: () => void;
}

export function useCloudAccount({ localState, applyState, resetState }: UseCloudAccountOptions) {
  const [session, setSession] = useState<Session | null>(null);
  const [passwordRecovery, setPasswordRecovery] = useState(false);
  const [authReady, setAuthReady] = useState(!cloudConfigured);
  const [status, setStatus] = useState<AccountDataStatus>(cloudConfigured ? 'loading' : 'local-only');
  const [statusMessage, setStatusMessage] = useState('');
  const [cloudRecord, setCloudRecord] = useState<CloudStateRecord | null>(null);
  const stateRef = useRef(localState);
  stateRef.current = localState;
  const applyStateRef = useRef(applyState);
  applyStateRef.current = applyState;
  const resetStateRef = useRef(resetState);
  resetStateRef.current = resetState;
  const sessionRef = useRef<Session | null>(null);
  const revisionRef = useRef<number | null>(null);
  const lastSyncedJsonRef = useRef('');
  const accountRunRef = useRef(0);

  const isCurrentDeviceAccount = Boolean(session && localStorage.getItem(ACTIVE_USER_KEY) === session.user.id);
  const canAccessApp = (!cloudConfigured && !cloudConfigurationError) || Boolean(authReady && session && isCurrentDeviceAccount);

  const saveCurrentUserSelection = useCallback((userId: string, enableSync: boolean) => {
    localStorage.setItem(ACTIVE_USER_KEY, userId);
    localStorage.removeItem(localOnlyKey(userId));
    if (enableSync) localStorage.setItem(syncConsentKey(userId), 'true');
    else {
      localStorage.removeItem(syncConsentKey(userId));
      localStorage.setItem(localOnlyKey(userId), 'true');
    }
  }, []);

  const refreshCloudRecord = useCallback(async (userId: string) => {
    const runId = accountRunRef.current;
    setStatus('loading');
    setStatusMessage('');
    try {
      const record = await loadCloudState(userId);
      if (runId !== accountRunRef.current) return undefined;
      setCloudRecord(record);
      return record;
    } catch (error) {
      if (runId === accountRunRef.current) {
        setStatus('error');
        setStatusMessage(error instanceof Error ? error.message : 'Cloud data could not be loaded.');
      }
      return undefined;
    }
  }, []);

  const handleAuthSession = useCallback(async (nextSession: Session | null) => {
    accountRunRef.current++;
    const previousSession = sessionRef.current;
    if (previousSession && previousSession.user.id !== nextSession?.user.id) {
      saveAccountLocalCopy(previousSession.user.id, stateRef.current);
    }
    sessionRef.current = nextSession;
    if (!nextSession) setPasswordRecovery(false);
    setSession(nextSession);
    setAuthReady(true);
    setCloudRecord(null);
    revisionRef.current = null;
    lastSyncedJsonRef.current = '';

    if (!cloudConfigured || !nextSession) {
      setStatus('local-only');
      setStatusMessage('');
      return;
    }

    const userId = nextSession.user.id;
    const previousOwner = localStorage.getItem(ACTIVE_USER_KEY);
    const savedState = readAccountLocalCopy(userId);
    const localSelection = resolveLocalAccountSelection(previousOwner, userId, Boolean(savedState));
    if (localSelection === 'restore-account-copy' && savedState) applyStateRef.current(savedState);
    else if (localSelection === 'reset-other-account') resetStateRef.current();
    const selectionExists = localStorage.getItem(ACTIVE_USER_KEY) === userId;
    const syncEnabled = localStorage.getItem(syncConsentKey(userId)) === 'true';
    const localOnly = localStorage.getItem(localOnlyKey(userId)) === 'true';
    const canShowLocal = selectionExists && localOnly && !syncEnabled;
    setStatus(canShowLocal ? 'local-only' : 'loading');

    const record = await refreshCloudRecord(userId);
    if (record === undefined) return;
    const stillSelected = localStorage.getItem(ACTIVE_USER_KEY) === userId;
    const stillSyncEnabled = localStorage.getItem(syncConsentKey(userId)) === 'true';
    if (!stillSelected || !stillSyncEnabled) {
      setStatus(stillSelected ? 'local-only' : 'consent');
      return;
    }
    if (!record) {
      revisionRef.current = null;
      setStatus('consent');
      return;
    }
    revisionRef.current = record.revision;
    applyStateRef.current(record.state);
    lastSyncedJsonRef.current = JSON.stringify(record.state);
    setStatus('ready');
  }, [refreshCloudRecord]);

  useEffect(() => {
    if (!cloudConfigured || !supabase) {
      setAuthReady(true);
      setStatus('local-only');
      return;
    }

    let mounted = true;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      // Supabase recommends keeping auth listeners synchronous to avoid lock contention.
      if (event === 'PASSWORD_RECOVERY') setPasswordRecovery(true);
      queueMicrotask(() => {
        if (mounted) void handleAuthSession(nextSession);
      });
    });
    void getCloudSession()
      .then((current) => { if (mounted) void handleAuthSession(current); })
      .catch(() => {
        if (mounted) {
          setAuthReady(true);
          setStatus('error');
          setStatusMessage('LUNA could not restore your account session. Sign in again.');
        }
      });
    return () => {
      mounted = false;
      subscription.unsubscribe();
      accountRunRef.current++;
    };
  }, [handleAuthSession]);

  const captureLocalBackup = useCallback((userId: string) => {
    localStorage.setItem(backupKey(userId), JSON.stringify(stateRef.current));
  }, []);

  const useCloudDataHere = useCallback(async () => {
    if (!session || !cloudRecord) throw new CloudSyncError('There is no cloud copy to load.');
    captureLocalBackup(session.user.id);
    applyStateRef.current(cloudRecord.state);
    saveCurrentUserSelection(session.user.id, true);
    revisionRef.current = cloudRecord.revision;
    lastSyncedJsonRef.current = JSON.stringify(cloudRecord.state);
    setStatus('ready');
    setStatusMessage('Cloud data is active on this device. A local backup was saved before it was loaded.');
  }, [captureLocalBackup, cloudRecord, saveCurrentUserSelection, session]);

  const uploadLocalData = useCallback(async () => {
    if (!session) throw new CloudSyncError('Sign in before syncing.');
    const existing = await loadCloudState(session.user.id);
    if (existing) {
      setCloudRecord(existing);
      setStatus('conflict');
      throw new CloudSyncError('A cloud copy already exists. Choose whether to use it or explicitly replace it.');
    }
    let record: CloudStateRecord;
    try {
      record = await createCloudState(session.user.id, stateRef.current);
    } catch (error) {
      if (error instanceof CloudSyncError && error.code === '23505') {
        const latest = await loadCloudState(session.user.id);
        setCloudRecord(latest);
        setStatus(latest ? 'conflict' : 'error');
        throw new CloudSyncError(latest
          ? 'A cloud copy was created from another device. Choose which version to keep.'
          : 'The cloud save may have completed elsewhere. Reload the account data before trying again.', '23505');
      }
      throw error;
    }
    saveCurrentUserSelection(session.user.id, true);
    saveAccountLocalCopy(session.user.id, record.state);
    revisionRef.current = record.revision;
    lastSyncedJsonRef.current = JSON.stringify(record.state);
    setCloudRecord(record);
    setStatus('ready');
    setStatusMessage('This device’s chat, memories and preferences were uploaded to your LUNA account.');
  }, [saveCurrentUserSelection, session]);

  const replaceCurrentCloudData = useCallback(async () => {
    if (!session || !cloudRecord) throw new CloudSyncError('Reload the cloud copy before replacing it.');
    const record = await replaceCloudState(session.user.id, cloudRecord.revision, stateRef.current);
    if (!record) {
      const latest = await loadCloudState(session.user.id);
      setCloudRecord(latest);
      revisionRef.current = latest?.revision ?? null;
      setStatus('conflict');
      throw new CloudSyncError('Another device saved a newer version. Review both options before continuing.');
    }
    saveCurrentUserSelection(session.user.id, true);
    saveAccountLocalCopy(session.user.id, record.state);
    revisionRef.current = record.revision;
    lastSyncedJsonRef.current = JSON.stringify(record.state);
    setCloudRecord(record);
    setStatus('ready');
    setStatusMessage('The account copy now matches this device.');
  }, [cloudRecord, saveCurrentUserSelection, session]);

  const useThisDeviceOnly = useCallback(() => {
    if (!session) throw new CloudSyncError('Sign in before choosing a data source.');
    saveCurrentUserSelection(session.user.id, false);
    saveAccountLocalCopy(session.user.id, stateRef.current);
    revisionRef.current = null;
    setStatus('local-only');
    setStatusMessage('This device stays local-only. Sign-in protects online AI access; conversations and memories will not sync.');
  }, [saveCurrentUserSelection, session]);

  const syncNow = useCallback(async () => {
    if (!session) throw new CloudSyncError('Sign in before syncing.');
    const state = validateSyncedState(stateRef.current);
    const stateJson = JSON.stringify(state);
    let record: CloudStateRecord | null;
    if (revisionRef.current === null) {
      record = await loadCloudState(session.user.id);
      if (record) {
        setCloudRecord(record);
        setStatus('conflict');
        throw new CloudSyncError('A cloud copy already exists. Choose which version to keep.');
      }
      record = await createCloudState(session.user.id, state);
    } else {
      record = await replaceCloudState(session.user.id, revisionRef.current, state);
      if (!record) {
        const latest = await loadCloudState(session.user.id);
        setCloudRecord(latest);
        revisionRef.current = latest?.revision ?? null;
        setStatus('conflict');
        throw new CloudSyncError('Another device saved newer data. Automatic sync paused to protect both copies.');
      }
    }
    revisionRef.current = record.revision;
    lastSyncedJsonRef.current = stateJson;
    saveAccountLocalCopy(session.user.id, state);
    setCloudRecord(record);
    setStatus('ready');
    setStatusMessage('Synced with your LUNA account.');
  }, [session]);

  const resolveWithCloud = useCallback(async () => {
    if (!session || !cloudRecord) throw new CloudSyncError('Reload the cloud copy before resolving this conflict.');
    captureLocalBackup(session.user.id);
    applyStateRef.current(cloudRecord.state);
    revisionRef.current = cloudRecord.revision;
    lastSyncedJsonRef.current = JSON.stringify(cloudRecord.state);
    setStatus('ready');
    setStatusMessage('The latest account copy is now active here. The previous local copy was backed up.');
  }, [captureLocalBackup, cloudRecord, session]);

  const retryCloudLoad = useCallback(async () => {
    if (!session) throw new CloudSyncError('Sign in before loading cloud data.');
    const previousRevision = revisionRef.current;
    const before = normalizeSyncedState(stateRef.current);
    const beforeJson = before ? JSON.stringify(before) : '';
    const localHasChanges = Boolean(beforeJson && beforeJson !== lastSyncedJsonRef.current);
    accountRunRef.current++;
    const record = await refreshCloudRecord(session.user.id);
    if (record === undefined) return;
    const isSelected = localStorage.getItem(ACTIVE_USER_KEY) === session.user.id;
    const syncEnabled = localStorage.getItem(syncConsentKey(session.user.id)) === 'true';
    if (!isSelected || !syncEnabled) {
      setStatus(isSelected ? 'local-only' : 'consent');
      return;
    }
    if (record) {
      const retryDecision = resolveSyncRetryDecision(localHasChanges, previousRevision, record.revision);
      setCloudRecord(record);
      if (retryDecision === 'resolve-conflict') {
        revisionRef.current = record.revision;
        setStatus('conflict');
        setStatusMessage('Both this device and the cloud changed. Choose which copy to keep.');
        return;
      }
      revisionRef.current = record.revision;
      if (retryDecision === 'keep-local-and-sync') {
        setStatus('ready');
        try {
          await syncNow();
        } catch (error) {
          setStatus('error');
          setStatusMessage(error instanceof Error ? error.message : 'Local changes remain saved on this device.');
          throw error;
        }
        return;
      }
      applyStateRef.current(record.state);
      lastSyncedJsonRef.current = JSON.stringify(record.state);
      setStatus('ready');
    } else {
      revisionRef.current = null;
      setStatus('consent');
    }
  }, [refreshCloudRecord, session, syncNow]);

  useEffect(() => {
    if (!session || status !== 'error') return;
    const retryWhenOnline = () => {
      void retryCloudLoad().catch((error) => {
        setStatus('error');
        setStatusMessage(error instanceof Error ? error.message : 'Cloud sync could not recover.');
      });
    };
    window.addEventListener('online', retryWhenOnline);
    return () => window.removeEventListener('online', retryWhenOnline);
  }, [retryCloudLoad, session, status]);

  const localStateJson = JSON.stringify(localState);
  useEffect(() => {
    if (!session || status !== 'ready' || !cloudRecord) return;
    if (localState.messages.some((message) => message.isStreaming)) return;
    const normalizedState = normalizeSyncedState(localState);
    const snapshot = normalizedState ? JSON.stringify(normalizedState) : localStateJson;
    if (!snapshot || snapshot === lastSyncedJsonRef.current) return;
    const timer = window.setTimeout(() => {
      void syncNow().catch((error) => {
        setStatus((current) => current === 'conflict' ? current : 'error');
        setStatusMessage(error instanceof Error ? error.message : 'Cloud sync failed. Your local data remains saved.');
      });
    }, 900);
    return () => window.clearTimeout(timer);
  }, [cloudRecord, localStateJson, session, status, syncNow]);

  const signIn = useCallback(async (email: string, password: string) => signInWithPassword(email, password), []);
  const signUp = useCallback(async (email: string, password: string) => {
    const result = await signUpWithPassword(email, password);
    return result.needsEmailConfirmation;
  }, []);
  const resetPassword = useCallback(async (email: string) => sendPasswordReset(email), []);
  const updatePassword = useCallback(async (password: string) => {
    await updateAccountPassword(password);
    setPasswordRecovery(false);
  }, []);
  const signOut = useCallback(async () => {
    accountRunRef.current++;
    if (sessionRef.current) {
      saveAccountLocalCopy(sessionRef.current.user.id, stateRef.current);
    }
    await signOutCloudAccount();
    sessionRef.current = null;
    setPasswordRecovery(false);
    setSession(null);
    setStatus('consent');
    setCloudRecord(null);
    revisionRef.current = null;
  }, []);

  const setupSyncAgain = useCallback(async () => {
    if (!session) return;
    localStorage.removeItem(localOnlyKey(session.user.id));
    localStorage.removeItem(ACTIVE_USER_KEY);
    setStatus('consent');
    await retryCloudLoad();
  }, [retryCloudLoad, session]);

  return {
    configured: cloudConfigured,
    configurationError: cloudConfigurationError,
    session,
    passwordRecovery,
    authReady,
    status,
    statusMessage,
    cloudRecord,
    lastSyncedAt: cloudRecord?.updatedAt ?? null,
    canAccessApp,
    signIn,
    signUp,
    resetPassword,
    updatePassword,
    signOut,
    useCloudDataHere,
    uploadLocalData,
    replaceCurrentCloudData,
    resolveWithCloud,
    resolveWithThisDevice: replaceCurrentCloudData,
    useThisDeviceOnly,
    syncNow,
    retryCloudLoad,
    setupSyncAgain,
  };
}
