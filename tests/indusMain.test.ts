import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createContext, runInContext } from 'node:vm';
import test from 'node:test';

// Run the real main-process protocol in isolation; substitute only the Electron
// lifecycle, worker pipe and window so no profile, network or model is opened.
function protocol() {
  const require = createRequire(import.meta.url);
  const commands: string[] = [];
  const context = createContext({
    require: (name: string) => name === 'electron' ? { app: {
      setName() {}, setAppUserModelId() {}, getPath: () => 'test', setPath() {},
      requestSingleInstanceLock: () => false, quit() {},
    } } : require(name),
    process: { env: {} }, Buffer, setTimeout, clearTimeout, commands,
  });
  const evaluate = (script: string) => runInContext(script, context);
  evaluate(readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8'));
  evaluate(`indusChild = { stdin: { write: line => commands.push(JSON.parse(line).type) } };
    indusStatus.state = 'ready';
    const sender = { isDestroyed: () => false, send() {} };`);
  return { evaluate, commands };
}

test('cancellation before worker readiness supersedes the cold request', async () => {
  const { evaluate, commands } = protocol();
  evaluate('let ready; ensureIndusWorker = () => new Promise(resolve => { ready = resolve; })');
  const oldRequest = evaluate("synthesizeIndus(sender, 'old_test_request', 'पहली बात।')");
  await evaluate('cancelIndusRequests()');
  evaluate('ready()');
  await Promise.resolve();
  const sent = [...commands];
  // Settle the baseline implementation too so a failed assertion leaves no timer.
  evaluate("failIndusRequests(new Error('cleanup'))");
  await assert.rejects(oldRequest, /cancelled/);
  assert.deepEqual(sent, []);
});

test('a complete bounded stream with more than 101 ordered packets is acknowledged', async () => {
  const { evaluate } = protocol();
  evaluate('ensureIndusWorker = async () => {}');
  const result = evaluate("synthesizeIndus(sender, 'long_test_request', 'लंबा जवाब।')");
  await Promise.resolve();
  evaluate(`const id = 'long_test_request';
    const pending = indusPendingRequests.get(id);
    const bytes = Buffer.alloc(44 + 3840).toString('base64');
    for (let index = 0; index < 113; index++) {
      handleIndusWorkerLine(JSON.stringify({ type:'chunk', requestId:id, audioBase64:bytes, durationMs:80, index }), indusChild);
      if (pending.sentChunkIndexes.has(index)) pending.acknowledgedChunkIndexes.add(index);
    }
    handleIndusWorkerLine(JSON.stringify({ type:'result', requestId:id, ok:true, sampleRate:24000, chunkCount:113, durationMs:9040 }), indusChild);`);
  assert.equal((await result).chunkCount, 113);
});
