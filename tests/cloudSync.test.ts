import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { normalizeSyncedState, validateSyncedState, CloudSyncError, resolveSyncRetryDecision } from '../src/services/cloudSyncService';
import { resolveLocalAccountSelection } from '../src/hooks/useCloudAccount';
import type { UserProfile } from '../src/types';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const profile: UserProfile = {
  name: 'LUNA user', title: 'LUNA user', languageMode: 'hindi', autoSpeak: false,
  speechRate: 1, speechPitch: 1, preferredVoiceURI: '', isMemoryEnabled: true,
  keepScreenAwake: false, voiceEngine: 'auto', autoListenAfterSpeak: false,
  autoSendVoice: true, enableSearch: false,
};

const validState = {
  profile,
  persona: 'balanced',
  messages: [
    { id: 'msg-1', role: 'user', content: 'hello', timestamp: '2026-11-10T00:00:00.000Z' },
    { id: 'msg-partial', role: 'model', content: 'partial', timestamp: '2026-11-10T00:00:00.000Z', isStreaming: true },
  ],
  memories: [{ id: 'mem-1', category: 'personal', content: 'Only upload with consent', createdAt: '2026-11-10T00:00:00.000Z', consentConfirmed: true }],
  memoryEnabled: true,
};

test('cloud state normalization keeps app data and removes transient message flags', () => {
  const result = normalizeSyncedState(validState);
  assert.ok(result);
  assert.equal(result.messages[0].content, 'hello');
  assert.equal(result.messages.some((message) => message.id === 'msg-partial'), false);
  assert.equal(result.memories[0].content, 'Only upload with consent');
});

test('cloud state validation rejects malformed and oversized conversation snapshots', () => {
  assert.equal(normalizeSyncedState({ ...validState, persona: 'untrusted-persona' }), null);
  assert.equal(normalizeSyncedState({ ...validState, messages: [{ ...validState.messages[0], role: 'admin' }] }), null);
  assert.throws(() => validateSyncedState({ ...validState, messages: Array.from({ length: 1001 }, (_, index) => ({ id: `m${index}`, role: 'user', content: 'x', timestamp: 'now' })) } as any), CloudSyncError);
});

test('cloud state accepts the ElevenLabs and offline voice engine selections', () => {
  for (const voiceEngine of ['elevenlabs', 'offline'] as const) {
    assert.ok(normalizeSyncedState({
      ...validState,
      profile: { ...profile, voiceEngine },
    }));
  }
});

test('cloud migration enforces authenticated user ownership on every operation', () => {
  const migration = readFileSync(path.join(root, 'supabase', 'migrations', '20261110000000_luna_user_state.sql'), 'utf8');
  assert.match(migration, /enable row level security/i);
  assert.match(migration, /force row level security/i);
  assert.match(migration, /revoke all on table public\.luna_user_state from anon, authenticated/i);
  assert.match(migration, /grant select, insert, update, delete on table public\.luna_user_state to authenticated/i);
  for (const action of ['select', 'insert', 'update', 'delete']) {
    assert.match(migration, new RegExp(`for ${action} to authenticated`, 'i'));
  }
  assert.equal((migration.match(/auth\.uid\(\)/g) || []).length, 5);
  assert.doesNotMatch(migration, /service_role|secret key/i);
});

test('switching accounts never reuses another account’s local state', () => {
  assert.equal(resolveLocalAccountSelection('user-a', 'user-b', false), 'reset-other-account');
  assert.equal(resolveLocalAccountSelection('user-a', 'user-b', true), 'restore-account-copy');
  assert.equal(resolveLocalAccountSelection(null, 'first-account', false), 'keep-unclaimed-local');
});

test('sync retry preserves local edits and pauses on concurrent cloud edits', () => {
  assert.equal(resolveSyncRetryDecision(true, 4, 4), 'keep-local-and-sync');
  assert.equal(resolveSyncRetryDecision(false, 4, 5), 'use-cloud-copy');
  assert.equal(resolveSyncRetryDecision(true, 4, 5), 'resolve-conflict');
  assert.equal(resolveSyncRetryDecision(true, null, 1), 'resolve-conflict');
});
