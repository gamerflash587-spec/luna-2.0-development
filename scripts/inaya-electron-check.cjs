// Explicit source-development test entry. No test command or filesystem API is exposed through IPC.
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
const expected = path.join(process.env.LOCALAPPDATA, 'LUNA-Sanitized-Source-Dev');
const origin = 'http://127.0.0.1:3018';
if (process.env.LUNA_SOURCE_DEV !== '1' || process.env.LUNA_DEV_USER_DATA_DIR !== expected
    || process.env.LUNA_DEV_SERVER_URL !== origin) throw Error('Use the isolated source launcher.');
const folder = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'luna-inaya-session-'));
const cases = [
  ['cold-replace', 'नया जवाब तैयार है।', 'replace'],
  ['hindi', 'पहला शब्द नमस्ते है। आखिरी शब्द अलविदा।'],
  ['english', 'Hello Aarav. I love you. Your interest in technology makes sense.'],
  ['normal-route', 'Hello, how are you? आज तुम्हारा दिन कैसा रहा?', 'normal'],
  ['same-inaya', 'Hello, how are you? आज तुम्हारा दिन कैसा रहा?'],
  ['original', 'Hello Aarav, आज हम AI की बात करेंगे। Sir, your computer assistant can explain this technology.'],
  ['candidate', 'Hello Aarav, आज हम A I की बात करेंगे। Sir, your computer assistant can explain this technology.'],
  ['mixed-repeat', 'Hello Aarav, आज हम AI की बात करेंगे। Sir, your computer assistant can explain this technology.'],
  ['stream', 'पहले सुनो। आज थोड़ा आराम करो। फिर हम साथ बात करेंगे।', 'stream'],
  ['interrupt', 'पहला शब्द नमस्ते है। आखिरी शब्द अलविदा।', 'interrupt'],
  ['recovery', 'Hello again. मैं यहीं हूँ।'],
  ['long', 'पहले हम आराम से बात करेंगे। '.repeat(11) + 'The last word is goodbye.'],
  ['long-numbers', Array.from({ length: 22 }, (_, i) => `आज ${2345 + i} रुपये जमा हुए।`).join(' ') + ' आखिरी शब्द अलविदा।'],
  ['long-unpunctuated-stop', 'आज हम साथ बैठकर बात करेंगे '.repeat(90).trimEnd() + '।', 'interrupt'],
];
app.once('browser-window-created', (_, window) => {
  window.webContents.once('did-finish-load', async () => {
    const wc = window.webContents;
    const execute = expression => {
      if (new URL(wc.getURL()).origin !== origin) throw Error('Unexpected test origin');
      return wc.executeJavaScript(expression, true);
    };
    const results = [];
    try {
      for (const [id, text, mode] of cases) {
        const result = await execute(`import('/scripts/inaya-renderer-check.mjs').then(m => m.measure(${JSON.stringify(text)}, ${JSON.stringify(mode || 'inaya')}))`);
        if (result.wav) fs.writeFileSync(path.join(folder, id + '.wav'), Buffer.from(result.wav, 'base64'));
        delete result.wav;
        results.push({ id, text, ...result });
        fs.writeFileSync(path.join(folder, 'results.json'), JSON.stringify(results, null, 2));
      }
      const labReady = await execute(`(async () => {
        if (![...document.querySelectorAll('summary')].some(el => el.textContent.includes('Inaya quality lab'))) {
          document.querySelector('button[title="Settings & Audio Voices"]')?.click();
        }
        for (let i=0;i<40&&!document.querySelector('[data-category="advanced"]');i++) await new Promise(r=>setTimeout(r,100));
        document.querySelector('[data-category="advanced"]')?.click();
        await new Promise(r=>setTimeout(r,100));
        const diagnostics=document.querySelector('[data-settings-page="advanced"] details');
        if(diagnostics) diagnostics.open=true;
        for (let i = 0; i < 40 && !document.querySelector('[data-inaya-comparison]'); i++) {
          await new Promise(resolve => setTimeout(resolve, 150));
        }
        const lab = [...document.querySelectorAll('summary')].find(el => el.textContent.includes('Inaya quality lab'));
        if (lab) { lab.parentElement.open = true; lab.scrollIntoView({block:'start'}); }
        const controls = document.querySelector('[data-inaya-comparison]');
        controls?.scrollIntoView({block:'center'});
        return Boolean(lab && controls && controls.getBoundingClientRect().height);
      })()`);
      fs.writeFileSync(path.join(folder, 'listening-screen.txt'), labReady ? 'OPEN' : 'NOT VISIBLE');
      const passed = results.every(row => !row.error && row.starts === 1 && (cases.find(c => c[0] === row.id)?.[2] === 'interrupt'
        ? row.stopRequested : row.arrivals.length > 0 && row.mismatchedBuffers === 0
          && row.scheduledBuffers === row.arrivals.length && row.scheduledBuffers === row.ended
          && row.arrivals.length === row.segments.reduce((sum, s) => sum + (s.chunkCount || 0), 0)));
      fs.writeFileSync(path.join(folder, 'verdict.txt'), passed ? 'PASS' : 'FAIL: inspect per-case results');
    } catch (error) {
      fs.writeFileSync(path.join(folder, 'failed.txt'), String(error.message).slice(0, 350));
    }
  });
});
require('../electron/main.cjs');
