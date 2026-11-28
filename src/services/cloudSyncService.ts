import type { PostgrestError } from '@supabase/supabase-js';
import type { MemoryItem, Message, PersonaId, UserProfile } from '../types';
import { supabase } from './supabaseClient';

export interface SyncedLunaState {
  profile: UserProfile;
  persona: PersonaId;
  messages: Message[];
  memories: MemoryItem[];
  memoryEnabled: boolean;
}

export interface CloudStateRecord {
  revision: number;
  state: SyncedLunaState;
  updatedAt: string;
}

export type SyncRetryDecision = 'keep-local-and-sync' | 'use-cloud-copy' | 'resolve-conflict';

export function resolveSyncRetryDecision(localHasChanges: boolean, previousRevision: number | null, cloudRevision: number): SyncRetryDecision {
  if (!localHasChanges) return 'use-cloud-copy';
  if (previousRevision === null || previousRevision !== cloudRevision) return 'resolve-conflict';
  return 'keep-local-and-sync';
}

export class CloudSyncError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
    this.name = 'CloudSyncError';
  }
}

const PERSONAS = new Set<PersonaId>(['balanced', 'jarvis', 'academic', 'engineer', 'creator']);
const MEMORY_CATEGORIES = new Set(['preference', 'project', 'directive', 'personal']);
const MAX_MESSAGES = 1000;
const MAX_STATE_BYTES = 1_000_000;

export function normalizeSyncedState(value: unknown): SyncedLunaState | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Record<string, any>;
  if (!candidate.profile || typeof candidate.profile !== 'object' || !PERSONAS.has(candidate.persona)) return null;
  if (!Array.isArray(candidate.messages) || !Array.isArray(candidate.memories) || typeof candidate.memoryEnabled !== 'boolean') return null;
  if (candidate.messages.length > MAX_MESSAGES || candidate.memories.length > 500) return null;

  const profile = candidate.profile as Record<string, any>;
  const languageModes = new Set(['auto', 'hinglish', 'hindi', 'english']);
  const voiceEngines = new Set(['auto', 'elevenlabs', 'gemini', 'offline', 'webspeech']);
  if (typeof profile.name !== 'string' || profile.name.length > 80 || typeof profile.title !== 'string' || profile.title.length > 80) return null;
  if (!languageModes.has(profile.languageMode) || !voiceEngines.has(profile.voiceEngine)) return null;
  if (typeof profile.preferredVoiceURI !== 'string' || profile.preferredVoiceURI.length > 200) return null;
  if (typeof profile.speechRate !== 'number' || profile.speechRate < 0.5 || profile.speechRate > 2) return null;
  if (typeof profile.speechPitch !== 'number' || profile.speechPitch < 0 || profile.speechPitch > 2) return null;
  for (const key of ['autoSpeak', 'isMemoryEnabled', 'keepScreenAwake', 'autoListenAfterSpeak', 'autoSendVoice', 'enableSearch']) {
    if (typeof profile[key] !== 'boolean') return null;
  }

  const messages: Message[] = [];
  for (const item of candidate.messages) {
    if (item?.isStreaming || item?.isError || item?.isOfflineNotice) continue;
    if (!item || typeof item.id !== 'string' || item.id.length > 128 || typeof item.content !== 'string' || item.content.length > 50000 || typeof item.timestamp !== 'string' || item.timestamp.length > 80) return null;
    if (item.role !== 'user' && item.role !== 'model' && item.role !== 'system') return null;
    messages.push({ id: item.id, role: item.role, content: item.content, timestamp: item.timestamp });
  }

  const memories: MemoryItem[] = [];
  for (const item of candidate.memories) {
    if (!item || typeof item.id !== 'string' || item.id.length > 128 || typeof item.content !== 'string' || item.content.length > 5000 || typeof item.createdAt !== 'string' || item.createdAt.length > 80) return null;
    if (!MEMORY_CATEGORIES.has(item.category) || typeof item.consentConfirmed !== 'boolean') return null;
    memories.push({ id: item.id, category: item.category, content: item.content, createdAt: item.createdAt, consentConfirmed: item.consentConfirmed });
  }

  const serialized = JSON.stringify({ ...candidate, messages, memories });
  if (new TextEncoder().encode(serialized).byteLength > MAX_STATE_BYTES) return null;

  return {
    profile: profile as UserProfile,
    persona: candidate.persona,
    messages,
    memories,
    memoryEnabled: candidate.memoryEnabled,
  };
}

export function validateSyncedState(value: SyncedLunaState): SyncedLunaState {
  const normalized = normalizeSyncedState(value);
  if (!normalized) throw new CloudSyncError('This device has too much or invalid data to sync. Export a backup and reduce the chat history before trying again.');
  return normalized;
}

function throwCloudError(error: PostgrestError | Error): never {
  const code = 'code' in error ? error.code : undefined;
  if (code === '42P01' || code === 'PGRST205') {
    throw new CloudSyncError('LUNA cloud storage is not installed yet. Apply the included database migration first.', code);
  }
  throw new CloudSyncError('LUNA could not sync with the cloud. Check the connection and try again.', code);
}

type RawCloudRow = { revision: number; state: unknown; updated_at: string };

function mapRow(row: RawCloudRow): CloudStateRecord {
  const state = normalizeSyncedState(row.state);
  if (!state || !Number.isInteger(row.revision) || row.revision < 1 || typeof row.updated_at !== 'string') {
    throw new CloudSyncError('The saved LUNA cloud data is invalid. Your local data has not been replaced.');
  }
  return { revision: row.revision, state, updatedAt: row.updated_at };
}

export async function loadCloudState(userId: string): Promise<CloudStateRecord | null> {
  if (!supabase) throw new CloudSyncError('Cloud storage is not configured.');
  const { data, error } = await supabase
    .from('luna_user_state')
    .select('revision,state,updated_at')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throwCloudError(error);
  return data ? mapRow(data as RawCloudRow) : null;
}

export async function createCloudState(userId: string, value: SyncedLunaState): Promise<CloudStateRecord> {
  if (!supabase) throw new CloudSyncError('Cloud storage is not configured.');
  const state = validateSyncedState(value);
  const { data, error } = await supabase
    .from('luna_user_state')
    .insert({ user_id: userId, revision: 1, state })
    .select('revision,state,updated_at')
    .single();
  if (error?.code === '23505') throw new CloudSyncError('Cloud data already exists. Reload it before replacing anything.', error.code);
  if (error) throwCloudError(error);
  return mapRow(data as RawCloudRow);
}

export async function replaceCloudState(
  userId: string,
  expectedRevision: number,
  value: SyncedLunaState,
): Promise<CloudStateRecord | null> {
  if (!supabase) throw new CloudSyncError('Cloud storage is not configured.');
  const state = validateSyncedState(value);
  const { data, error } = await supabase
    .from('luna_user_state')
    .update({ state, revision: expectedRevision + 1, updated_at: new Date().toISOString() })
    .eq('user_id', userId)
    .eq('revision', expectedRevision)
    .select('revision,state,updated_at')
    .maybeSingle();
  if (error) throwCloudError(error);
  return data ? mapRow(data as RawCloudRow) : null;
}
