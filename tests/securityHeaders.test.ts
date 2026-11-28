import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createContentSecurityPolicy, securityHeaders } from '../server/securityHeaders';

test('production CSP allows only the app, configured Supabase, and required static origins', () => {
  const policy = createContentSecurityPolicy('https://luna-project.supabase.co');
  assert.match(policy, /default-src 'self'/);
  assert.match(policy, /script-src 'self'/);
  assert.match(policy, /connect-src 'self' https:\/\/luna-project\.supabase\.co/);
  assert.match(policy, /fonts\.googleapis\.com/);
  assert.match(policy, /fonts\.gstatic\.com/);
  assert.match(policy, /media-src 'self' blob:/);
  assert.match(policy, /frame-ancestors 'none'/);
  assert.doesNotMatch(policy, /generativelanguage|service_role|secret key/i);
});

test('CSP refuses non-HTTPS Supabase origins and security middleware applies the policy', () => {
  assert.doesNotMatch(createContentSecurityPolicy('http://supabase.example'), /supabase\.example/);

  const headers: Record<string, string> = {};
  let continued = false;
  securityHeaders({} as any, { setHeader: (name: string, value: string) => { headers[name] = value; } } as any, () => { continued = true; });
  assert.ok(headers['Content-Security-Policy']);
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(continued, true);
});
