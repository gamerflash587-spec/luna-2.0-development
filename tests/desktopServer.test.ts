import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const previousEnvironment = new Map<string, string | undefined>();
for (const name of ['LUNA_CONFIG_DIR', 'LUNA_DESKTOP_MODE', 'LUNA_SERVER_AUTOSTART', 'NODE_ENV', 'SUPABASE_URL', 'LUNA_ALLOWED_USER_IDS']) {
  previousEnvironment.set(name, process.env[name]);
}

const testRoot = mkdtempSync(path.join(os.tmpdir(), 'luna-desktop-server-'));
const userConfig = path.join(testRoot, 'user-data');
const staticDirectory = path.join(testRoot, 'frontend');
mkdirSync(userConfig);
mkdirSync(staticDirectory);
writeFileSync(path.join(staticDirectory, 'index.html'), '<!doctype html><title>LUNA desktop test</title>', 'utf8');

process.env.LUNA_CONFIG_DIR = userConfig;
process.env.LUNA_DESKTOP_MODE = 'true';
process.env.LUNA_SERVER_AUTOSTART = 'false';
process.env.NODE_ENV = 'desktop';
process.env.SUPABASE_URL = '';
process.env.LUNA_ALLOWED_USER_IDS = '';

const { startLunaServer } = await import('../server');
let runningServer: Awaited<ReturnType<typeof startLunaServer>>['server'] | null = null;

after(async () => {
  if (runningServer?.listening) {
    await new Promise<void>((resolve, reject) => runningServer!.close((error) => error ? reject(error) : resolve()));
  }
  rmSync(testRoot, { recursive: true, force: true });
  for (const [name, value] of previousEnvironment) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

test('desktop backend binds only to loopback, serves the app and closes cleanly', async () => {
  const handle = await startLunaServer({ host: '127.0.0.1', port: 0, staticDirectory });
  runningServer = handle.server;
  assert.equal(handle.host, '127.0.0.1');
  assert.ok(handle.port > 0);

  const page = await fetch(`http://127.0.0.1:${handle.port}/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /LUNA desktop test/);

  const api = await fetch(`http://127.0.0.1:${handle.port}/api/voice-status`);
  assert.equal(api.status, 200);
  assert.equal((await api.json() as { hasApiKey: boolean }).hasApiKey, false);

  await new Promise<void>((resolve, reject) => handle.server.close((error) => error ? reject(error) : resolve()));
  runningServer = null;
  assert.equal(handle.server.listening, false);
});
