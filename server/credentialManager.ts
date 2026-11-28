export type CredentialProvider = 'gemini' | 'elevenlabs';

export interface ProviderCredential {
  id: string;
  secret: string;
  source: 'secure-storage' | 'environment';
}

interface CredentialHealth {
  status?: string;
  cooldownUntil?: number;
}

interface RuntimeCredentialState {
  geminiKeys?: Array<{ id: string; secret: string; status?: string }>;
  elevenLabsKeys?: Array<{ id: string; secret: string; status?: string }>;
  elevenLabsVoiceId?: string;
  elevenLabsModel?: string;
  preferredTtsProvider?: string;
  fallbackTtsProvider?: string;
  setupComplete?: boolean;
  health?: Partial<Record<CredentialProvider, Record<string, CredentialHealth>>>;
}

declare global {
  // Populated only by the Electron main process after OS-backed decryption.
  // It is not exposed to the renderer or attached to an HTTP response.
  var __LUNA_CREDENTIALS__: RuntimeCredentialState | undefined;
  var __LUNA_CREDENTIAL_HEALTH_UPDATED__: ((provider: CredentialProvider, id: string) => void) | undefined;
}

const lastUsedCredential: Partial<Record<CredentialProvider, string>> = {};

const KEY_STATUSES = new Set([
  'unverified',
  'verified',
  'invalid',
  'attention',
  'cooldown',
  'temporarily-unavailable',
  'shared-limit',
  'environment-configured',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function normalizeManagedKeys(value: unknown): Array<{ id: string; secret: string; status?: string }> {
  if (!Array.isArray(value) || value.length > 32) throw new Error('Invalid local credential state.');
  const seen = new Set<string>();
  return value.map((candidate) => {
    if (!isRecord(candidate)) throw new Error('Invalid local credential state.');
    const { id, secret, status } = candidate;
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(id) || seen.has(id)
      || typeof secret !== 'string' || secret.length < 12 || secret.length > 512 || /\s/.test(secret)
      || (status !== undefined && (typeof status !== 'string' || !KEY_STATUSES.has(status)))) {
      throw new Error('Invalid local credential state.');
    }
    seen.add(id);
    return { id, secret, ...(typeof status === 'string' ? { status } : {}) };
  });
}

/**
 * Install a short-lived credential snapshot supplied by the trusted Electron
 * main process. This is used only by the isolated source-development backend;
 * provider keys never enter renderer code or persistent backend files.
 */
export function installTrustedCredentialSnapshot(snapshot: unknown): void {
  if (!isRecord(snapshot) || snapshot.version !== 1) throw new Error('Invalid local credential state.');

  const geminiKeys = normalizeManagedKeys(snapshot.geminiKeys);
  const elevenLabsKeys = normalizeManagedKeys(snapshot.elevenLabsKeys);
  const voiceId = snapshot.elevenLabsVoiceId;
  const model = snapshot.elevenLabsModel;
  const preferred = snapshot.preferredTtsProvider;
  const fallback = snapshot.fallbackTtsProvider;
  const setupComplete = snapshot.setupComplete;
  if (typeof voiceId !== 'string' || (voiceId && !/^[A-Za-z0-9_-]{6,128}$/.test(voiceId))
    || typeof model !== 'string' || !['eleven_v4', 'eleven_v4_turbo', 'eleven_flash_v2_5'].includes(model)
    || typeof preferred !== 'string' || !['auto', 'elevenlabs', 'gemini', 'offline', 'webspeech'].includes(preferred)
    || typeof fallback !== 'string' || !['gemini', 'offline', 'webspeech'].includes(fallback)
    || typeof setupComplete !== 'boolean') {
    throw new Error('Invalid local credential state.');
  }

  const health: RuntimeCredentialState['health'] = { gemini: {}, elevenlabs: {} };
  if (isRecord(snapshot.health)) {
    for (const provider of ['gemini', 'elevenlabs'] as const) {
      const providerHealth = snapshot.health[provider];
      if (!isRecord(providerHealth)) continue;
      const validIds = new Set([
        ...(provider === 'gemini' ? geminiKeys : elevenLabsKeys).map((entry) => entry.id),
        'environment',
      ]);
      for (const [id, value] of Object.entries(providerHealth)) {
        if (!validIds.has(id) || !isRecord(value) || typeof value.status !== 'string' || !KEY_STATUSES.has(value.status)) continue;
        const cooldownUntil = value.cooldownUntil;
        health[provider]![id] = {
          status: value.status,
          ...(typeof cooldownUntil === 'number' && Number.isFinite(cooldownUntil) ? { cooldownUntil } : {}),
        };
      }
    }
  }

  globalThis.__LUNA_CREDENTIALS__ = {
    geminiKeys,
    elevenLabsKeys,
    elevenLabsVoiceId: voiceId,
    elevenLabsModel: model,
    preferredTtsProvider: preferred,
    fallbackTtsProvider: fallback,
    setupComplete,
    health,
  };
  delete lastUsedCredential.gemini;
  delete lastUsedCredential.elevenlabs;
}

function runtimeState(): RuntimeCredentialState {
  return globalThis.__LUNA_CREDENTIALS__ || {};
}

function environmentSecret(provider: CredentialProvider): string {
  if (provider === 'gemini') return (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
  return (process.env.ELEVENLABS_API_KEY || '').trim();
}

function managedSecrets(provider: CredentialProvider): ProviderCredential[] {
  const state = runtimeState();
  const entries = provider === 'gemini' ? state.geminiKeys : state.elevenLabsKeys;
  return (Array.isArray(entries) ? entries : [])
    .filter((entry) => entry && typeof entry.id === 'string' && typeof entry.secret === 'string' && entry.secret.length > 0)
    .map((entry) => ({ id: entry.id, secret: entry.secret, source: 'secure-storage' as const }));
}

export function configuredCredentialCount(provider: CredentialProvider): number {
  const keys = managedSecrets(provider);
  const envKey = environmentSecret(provider);
  return new Set([...keys.map((entry) => entry.secret), ...(envKey ? [envKey] : [])]).size;
}

export function getAllCredentialSecrets(provider: CredentialProvider): string[] {
  const entries = managedSecrets(provider);
  const envKey = environmentSecret(provider);
  if (envKey && !entries.some((entry) => entry.secret === envKey)) entries.push({ id: 'environment', secret: envKey, source: 'environment' });
  return entries.map((entry) => entry.secret);
}

/**
 * Return the configured keys in deterministic round-robin order, excluding
 * keys already known invalid or still in an explicit per-key cooldown.
 * Provider-wide quota and service failures never advance this cursor.
 */
export function getCredentialCandidates(provider: CredentialProvider, exclude: ReadonlySet<string> = new Set()): ProviderCredential[] {
  const state = runtimeState();
  const entries = managedSecrets(provider);
  const envKey = environmentSecret(provider);
  if (envKey && !entries.some((entry) => entry.secret === envKey)) {
    entries.push({ id: 'environment', secret: envKey, source: 'environment' });
  }
  const health = state.health?.[provider] || {};
  const now = Date.now();
  const eligible = entries.filter((entry) => {
    if (exclude.has(entry.id)) return false;
    const status = health[entry.id]?.status;
    if (status === 'invalid' || status === 'attention') return false;
    return (health[entry.id]?.cooldownUntil || 0) <= now;
  });
  if (!eligible.length) return [];
  const lastIndex = eligible.findIndex((entry) => entry.id === lastUsedCredential[provider]);
  const start = lastIndex < 0 ? 0 : (lastIndex + 1) % eligible.length;
  return [...eligible.slice(start), ...eligible.slice(0, start)];
}

export function markCredentialResult(
  provider: CredentialProvider,
  credential: ProviderCredential,
  result: { kind: 'success' | 'invalid' | 'key-rate-limit' | 'temporary' | 'shared-limit'; retryAfterSeconds?: number },
): void {
  const state = runtimeState();
  state.health ||= {};
  state.health[provider] ||= {};
  const health = state.health[provider] as Record<string, CredentialHealth>;
  if (result.kind === 'success') {
    health[credential.id] = { status: 'verified' };
    lastUsedCredential[provider] = credential.id;
    if (credential.source === 'secure-storage') {
      try { globalThis.__LUNA_CREDENTIAL_HEALTH_UPDATED__?.(provider, credential.id); } catch {}
    }
    return;
  }
  if (result.kind === 'invalid') {
    health[credential.id] = { status: 'attention' };
  } else if (result.kind === 'key-rate-limit') {
    const delay = Math.max(1, Math.min(3600, result.retryAfterSeconds || 30));
    health[credential.id] = { status: 'cooldown', cooldownUntil: Date.now() + delay * 1000 };
  } else if (result.kind === 'temporary') {
    health[credential.id] = { status: 'temporarily-unavailable', cooldownUntil: Date.now() + 5000 };
  } else {
    // Shared account/project quotas never mark individual keys unavailable.
    health[credential.id] = { status: 'shared-limit' };
  }
  if (credential.source === 'secure-storage') {
    try { globalThis.__LUNA_CREDENTIAL_HEALTH_UPDATED__?.(provider, credential.id); } catch {}
  }
}

export function isExplicitlyKeyScopedLimit(detail: string): boolean {
  const text = detail.toLowerCase();
  if (/per\s+(?:google\s+)?(?:cloud\s+)?project|project[-_ ](?:level|wide|quota)|account[-_ ](?:level|wide|quota)|billing|daily.{0,30}project/.test(text)) return false;
  return /per\s+(?:api\s+)?key|key[-_ ](?:specific|scoped|level)|api.?key.{0,40}(?:limit|quota)|quota.{0,40}api.?key/.test(text);
}

export function markConfiguredKeyForAttention(provider: CredentialProvider, id: string): void {
  const state = runtimeState();
  state.health ||= {};
  state.health[provider] ||= {};
  if (id !== 'environment') state.health[provider]![id] = { status: 'attention' };
}
