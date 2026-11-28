import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JWTPayload } from 'jose';
import { createUserAuth } from '../server/auth';
import { validateCloudBuildConfig, validateRuntimeConfig } from '../server/runtimeConfig';

async function runProtectedRequest(middleware: ReturnType<typeof createUserAuth>, authorization?: string) {
  const req = {
    userId: undefined as string | undefined,
    header: (name: string) => name.toLowerCase() === 'authorization' ? authorization : undefined,
  };
  const result: { status: number; body: any } = { status: 200, body: undefined };
  const res = {
    setHeader: () => res,
    status: (status: number) => { result.status = status; return res; },
    json: (body: unknown) => { result.body = body; return res; },
  };
  let calledNext = false;
  await middleware(req as any, res as any, () => { calledNext = true; });
  if (calledNext) result.body = { userId: req.userId };
  return result;
}

test('production auth rejects missing and invalid bearer tokens', async () => {
  const middleware = createUserAuth({
    supabaseUrl: 'https://project.example',
    environment: 'production',
    allowedUserIds: ['user-a'],
    verifyToken: async (token): Promise<JWTPayload> => {
      if (token !== 'valid-token') throw new Error('invalid');
      return { sub: 'user-a', role: 'authenticated' };
    },
  });
  const missing = await runProtectedRequest(middleware);
  assert.equal(missing.status, 401);
  assert.equal(missing.body.userId, undefined);
  const invalid = await runProtectedRequest(middleware, 'Bearer invalid-token');
  assert.equal(invalid.status, 401);
  assert.equal(invalid.body.userId, undefined);
});

test('production auth accepts only the verified user identity', async () => {
  const middleware = createUserAuth({
    supabaseUrl: 'https://project.example/',
    environment: 'production',
    allowedUserIds: ['user-a'],
    verifyToken: async (token): Promise<JWTPayload> => {
      assert.equal(token, 'valid-token');
      return { sub: 'user-a', role: 'authenticated' };
    },
  });
  const result = await runProtectedRequest(middleware, 'Bearer valid-token');
  assert.equal(result.status, 200);
  assert.equal(result.body.userId, 'user-a');
});

test('production auth fails closed when the identity provider is not configured', async () => {
  const result = await runProtectedRequest(createUserAuth({ supabaseUrl: '', environment: 'production' }));
  assert.equal(result.status, 503);
  assert.match(result.body.error, /not configured/i);
});

test('malformed development auth URL does not prevent local app startup', async () => {
  const middleware = createUserAuth({ supabaseUrl: 'not a URL', environment: 'development' });
  const result = await runProtectedRequest(middleware, 'Bearer token');
  assert.equal(result.status, 401);
});

test('production auth fails closed without an explicit account allowlist', async () => {
  const middleware = createUserAuth({
    supabaseUrl: 'https://project.example',
    environment: 'production',
    verifyToken: async () => ({ sub: 'user-a', role: 'authenticated' }),
  });
  const result = await runProtectedRequest(middleware, 'Bearer valid-token');
  assert.equal(result.status, 503);
  assert.match(result.body.error, /allowlist/i);
});

test('production auth denies verified accounts that are not on the allowlist', async () => {
  const middleware = createUserAuth({
    supabaseUrl: 'https://project.example',
    environment: 'production',
    allowedUserIds: ['user-a'],
    verifyToken: async () => ({ sub: 'user-b', role: 'authenticated' }),
  });
  const result = await runProtectedRequest(middleware, 'Bearer valid-token');
  assert.equal(result.status, 403);
  assert.match(result.body.error, /not enabled/i);
});

test('local development keeps the existing no-account workflow', async () => {
  const result = await runProtectedRequest(createUserAuth({ supabaseUrl: '', environment: 'development' }));
  assert.equal(result.status, 200);
  assert.equal(result.body.userId, 'local-development');
});

test('production startup requires HTTPS auth, an owner allowlist and the server Gemini key', () => {
  const errors = validateRuntimeConfig('production', {
    GEMINI_API_KEY: 'placeholder-only',
    SUPABASE_URL: 'http://project.example',
    LUNA_ALLOWED_USER_IDS: 'not-a-user-id',
  });
  assert.deepEqual(errors.map((problem) => problem.code).sort(), ['account-allowlist', 'supabase-url']);
  assert.deepEqual(validateRuntimeConfig('production', {} ).map((problem) => problem.code).sort(), ['account-allowlist', 'gemini-key', 'supabase-url']);
  assert.deepEqual(validateRuntimeConfig('development', {}).map((problem) => problem.code), []);
  assert.deepEqual(validateRuntimeConfig('production', {
    GEMINI_API_KEY: 'placeholder-only',
    SUPABASE_URL: 'https://project.example/unexpected-path',
    LUNA_ALLOWED_USER_IDS: '123e4567-e89b-12d3-a456-426614174000',
  }).map((problem) => problem.code), ['supabase-url']);
});

test('production cloud builds fail when browser authentication is missing', () => {
  assert.equal(validateCloudBuildConfig(true, {}).length, 3);
  assert.deepEqual(validateCloudBuildConfig(false, {}), []);
  assert.deepEqual(validateCloudBuildConfig(true, {
    VITE_SUPABASE_URL: 'https://project.example',
    VITE_SUPABASE_PUBLISHABLE_KEY: 'public-publishable-placeholder',
    SUPABASE_URL: 'https://project.example',
  }), []);
  assert.equal(validateCloudBuildConfig(true, {
    VITE_SUPABASE_URL: 'https://project.example',
    VITE_SUPABASE_PUBLISHABLE_KEY: 'public-publishable-placeholder',
    SUPABASE_URL: 'https://other-project.example',
  }).length, 1);
});
