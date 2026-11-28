import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import { resolveAppMode } from '../src/utils/appMode';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('Talk shortcut opens Talk Mode and normal launch still respects saved mode', () => {
  const manifest = JSON.parse(readFileSync(path.join(projectRoot, 'public', 'manifest.json'), 'utf8'));
  const talkShortcut = manifest.shortcuts.find((shortcut: any) => shortcut.short_name === 'Talk');
  assert.equal(talkShortcut?.url, '/?mode=talk');
  assert.equal(resolveAppMode('?mode=talk', 'chat'), 'talk');
  assert.equal(resolveAppMode('?mode=chat', 'talk'), 'chat');
  assert.equal(resolveAppMode('', 'talk'), 'talk');
  assert.equal(resolveAppMode('', null), 'chat');
});

test('service worker preserves unrelated caches and keeps API and voice assets network-only', async () => {
  const workerSource = readFileSync(path.join(projectRoot, 'public', 'sw.js'), 'utf8');
  const handlers = new Map<string, (event: any) => void>();
  const cacheNames = new Set(['luna-shell-v1', 'luna-static-v1', 'luna-app-shell-v1', 'unrelated-cache', 'other-app-cache']);
  const deletedCaches: string[] = [];
  const cacheEntries = new Map<string, Map<string, Response>>();
  const cacheAdds: Array<{ cache: string; paths: string[] }> = [];
  const origin = 'https://luna.test';
  let networkOffline = false;

  const cacheKey = (value: string | Request) => new URL(typeof value === 'string' ? value : value.url, origin).href;
  const cachesApi = {
    async keys() { return [...cacheNames]; },
    async delete(name: string) {
      deletedCaches.push(name);
      cacheEntries.delete(name);
      return cacheNames.delete(name);
    },
    async open(name: string) {
      cacheNames.add(name);
      if (!cacheEntries.has(name)) cacheEntries.set(name, new Map());
      const entries = cacheEntries.get(name)!;
      return {
        async addAll(paths: string[]) {
          cacheAdds.push({ cache: name, paths: [...paths] });
          for (const item of paths) entries.set(cacheKey(item), new Response(`cached:${item}`));
        },
        async match(value: string | Request) { return entries.get(cacheKey(value))?.clone(); },
        async put(value: string | Request, response: Response) { entries.set(cacheKey(value), response.clone()); },
      };
    },
  };

  const fetchMock = async (input: string | Request) => {
    if (networkOffline) throw new Error('offline test');
    const url = new URL(typeof input === 'string' ? input : input.url, origin);
    if (url.pathname === '/index.html') {
      return new Response('<link rel="stylesheet" href="/assets/app-AbCdEf12.css"><script src="/assets/app-XyZ12345.js"></script><audio src="/assets/aistudio/private-sample.mpeg"></audio>');
    }
    return new Response(`network:${url.pathname}`);
  };

  const selfMock = {
    location: { origin },
    clients: { claim: async () => {} },
    addEventListener(type: string, handler: (event: any) => void) { handlers.set(type, handler); },
    skipWaiting: async () => {},
  };

  runInNewContext(workerSource, {
    self: selfMock,
    caches: cachesApi,
    fetch: fetchMock,
    URL,
    Response,
    Set,
    Promise,
  });

  let installPromise!: Promise<void>;
  handlers.get('install')?.({ waitUntil: (promise: Promise<void>) => { installPromise = promise; } });
  await installPromise;

  const cachedBuildAssets = cacheAdds.flatMap((item) => item.paths);
  assert.ok(cachedBuildAssets.includes('/assets/app-AbCdEf12.css'));
  assert.ok(cachedBuildAssets.includes('/assets/app-XyZ12345.js'));
  assert.equal(cachedBuildAssets.some((item) => item.includes('private-sample')), false);

  let activatePromise!: Promise<void>;
  handlers.get('activate')?.({ waitUntil: (promise: Promise<void>) => { activatePromise = promise; } });
  await activatePromise;
  assert.deepEqual(deletedCaches.sort(), ['luna-app-shell-v1', 'luna-shell-v1', 'luna-static-v1'].sort());
  assert.ok(cacheNames.has('unrelated-cache'));
  assert.ok(cacheNames.has('other-app-cache'));

  const respond = async (url: string, mode = 'cors') => {
    const captured: { response: Promise<Response> | null } = { response: null };
    handlers.get('fetch')?.({
      request: { method: 'GET', url: `${origin}${url}`, mode },
      respondWith: (promise: Promise<Response>) => { captured.response = promise; },
    });
    return captured.response;
  };

  assert.equal(await respond('/api/health'), null);
  assert.equal(await respond('/assets/aistudio/private-sample.mpeg'), null);

  networkOffline = true;
  const offlineNavigation = await respond('/?mode=talk', 'navigate');
  assert.ok(offlineNavigation);
  assert.match(await offlineNavigation!.text(), /index\.html/);
});
