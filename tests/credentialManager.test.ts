import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  configuredCredentialCount,
  getCredentialCandidates,
  isExplicitlyKeyScopedLimit,
  markCredentialResult,
} from '../server/credentialManager';

const savedGeminiKey = process.env.GEMINI_API_KEY;
const savedApiKey = process.env.API_KEY;
const savedState = globalThis.__LUNA_CREDENTIALS__;
const savedHealthCallback = globalThis.__LUNA_CREDENTIAL_HEALTH_UPDATED__;

function setCredentialFixture() {
  process.env.GEMINI_API_KEY = 'test-environment-key';
  delete process.env.API_KEY;
  globalThis.__LUNA_CREDENTIALS__ = {
    geminiKeys: [
      { id: 'first', secret: 'test-managed-key-one' },
      { id: 'second', secret: 'test-managed-key-two' },
    ],
    health: { gemini: {}, elevenlabs: {} },
  };
}

afterEach(() => {
  if (savedGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = savedGeminiKey;
  if (savedApiKey === undefined) delete process.env.API_KEY;
  else process.env.API_KEY = savedApiKey;
  globalThis.__LUNA_CREDENTIALS__ = savedState;
  globalThis.__LUNA_CREDENTIAL_HEALTH_UPDATED__ = savedHealthCallback;
});

test('credential manager rotates in order only after a key succeeds', () => {
  setCredentialFixture();
  const initial = getCredentialCandidates('gemini');
  assert.deepEqual(initial.map((credential) => credential.id), ['first', 'second', 'environment']);
  markCredentialResult('gemini', initial[0], { kind: 'success' });
  assert.deepEqual(getCredentialCandidates('gemini').map((credential) => credential.id), ['second', 'environment', 'first']);
  assert.equal(configuredCredentialCount('gemini'), 3);
});

test('invalid and key-specific limited keys are skipped without unbounded retries', () => {
  setCredentialFixture();
  const candidates = getCredentialCandidates('gemini');
  const first = candidates.find((credential) => credential.id === 'first')!;
  const second = candidates.find((credential) => credential.id === 'second')!;
  markCredentialResult('gemini', first, { kind: 'invalid' });
  markCredentialResult('gemini', second, { kind: 'key-rate-limit', retryAfterSeconds: 600 });
  assert.deepEqual(getCredentialCandidates('gemini').map((credential) => credential.id), ['environment']);
});

test('shared project quota does not mark individual keys for rotation', () => {
  setCredentialFixture();
  const [first] = getCredentialCandidates('gemini');
  markCredentialResult('gemini', first, { kind: 'shared-limit' });
  assert.deepEqual(new Set(getCredentialCandidates('gemini').map((credential) => credential.id)), new Set(['first', 'second', 'environment']));
});

test('only explicitly key-scoped limits qualify for key rotation', () => {
  assert.equal(isExplicitlyKeyScopedLimit('rate limit exceeded per API key'), true);
  assert.equal(isExplicitlyKeyScopedLimit('project quota exceeded for the billing account'), false);
  assert.equal(isExplicitlyKeyScopedLimit('account-level daily limit'), false);
});
