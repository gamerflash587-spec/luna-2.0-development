// Opt-in development acceptance runner. Only fixed public text; cloud TTS blocked.
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
const origin = 'http://127.0.0.1:3018';
const expected = path.join(process.env.LOCALAPPDATA, 'LUNA-Sanitized-Source-Dev');
if (process.env.LUNA_SOURCE_DEV !== '1' || process.env.LUNA_DEV_USER_DATA_DIR !== expected || process.env.LUNA_DEV_SERVER_URL !== origin) throw Error('Use the dedicated development launcher.');
const folder = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'luna-three-voice-session-'));
const samples = require('./three-voice-samples.json');
app.once('browser-window-created', (_, window) => {
  window.webContents.once('did-finish-load', async () => {
    const wc = window.webContents;
    let blockedCloudRequests = 0;
    const originalRequests = [];
    wc.session.webRequest.onBeforeRequest({ urls: [`${origin}/api/tts*`] }, (details, done) => { blockedCloudRequests++; done({ cancel: true }); });
    const execute = code => { if (new URL(wc.getURL()).origin !== origin) throw Error('Unexpected source origin'); return wc.executeJavaScript(code, true); };
    try {
      const ui = await execute(`(async()=>{
        for(let i=0;i<50&&!document.querySelector('button[title="Settings & Audio Voices"]');i++) await new Promise(r=>setTimeout(r,200));
        document.querySelector('button[title="Settings & Audio Voices"]')?.click();
        for(let i=0;i<50&&!document.querySelector('[data-category="voice"]');i++)await new Promise(r=>setTimeout(r,100));
        document.querySelector('[data-category="voice"]')?.click();
        for(let i=0;i<50&&!document.querySelector('[data-luna-voice-selector]');i++) await new Promise(r=>setTimeout(r,100));
        const panel=document.querySelector('[data-luna-voice-selector]');
        if(!panel) throw Error('Voice settings not visible');
        const history=localStorage.getItem('luna_chat_history_v2');
        const original=JSON.parse(localStorage.getItem('luna_user_profile_v2')||'{}');
        const results=[];
        for(const voice of ['v1','v2','v3']) {
          panel.querySelector('[data-voice-card="'+voice+'"] button[aria-pressed]')?.click();
          await new Promise(r=>setTimeout(r,200));
          const stored=JSON.parse(localStorage.getItem('luna_user_profile_v2')||'{}');
          results.push({voice,selected:stored.lunaVoice===voice,historyUnchanged:history===localStorage.getItem('luna_chat_history_v2')});
        }
        // Restore only the original voice field, leaving all other settings intact.
        const current=JSON.parse(localStorage.getItem('luna_user_profile_v2')||'{}');
        if(original.lunaVoice===undefined) delete current.lunaVoice; else current.lunaVoice=original.lunaVoice;
        localStorage.setItem('luna_user_profile_v2',JSON.stringify(current));
        return {cards:panel.querySelectorAll('[data-voice-card]').length,selections:results,cloudPermissionUnchanged:JSON.stringify(current.cloudVoiceConsent)===JSON.stringify(original.cloudVoiceConsent)};
      })()`);
      fs.writeFileSync(path.join(folder, 'ui.json'), JSON.stringify(ui, null, 2));
      const results = [];
      for (const sample of samples) {
        const result = await execute(`import('/scripts/inaya-renderer-check.mjs').then(m=>m.measure(${JSON.stringify(sample.text)},'v2'))`);
        if (result.wav) fs.writeFileSync(path.join(folder, sample.id + '.wav'), Buffer.from(result.wav, 'base64'));
        delete result.wav;
        results.push({ ...sample, provider: 'indus', voice: 'Inaya', model: 'model-39899d3', submittedText: sample.text, acousticEmotion: 'unsupported; wording only; acoustic transcript not measured', ...result });
        fs.writeFileSync(path.join(folder, 'results.json'), JSON.stringify(results, null, 2));
      }
      for (const mode of ['v2stream','v2interrupt','v2']) {
        const result = await execute(`import('/scripts/inaya-renderer-check.mjs').then(m=>m.measure('पहले सुनो। We can do this together. फिर आगे बढ़ेंगे।',${JSON.stringify(mode)}))`);
        delete result.wav; results.push({id:mode,...result});
      }
      fs.writeFileSync(path.join(folder, 'results.json'), JSON.stringify(results, null, 2));
      fs.writeFileSync(path.join(folder, 'verdict.json'), JSON.stringify({
        cloudTests: 'not authorized; no live cloud tests', blockedCloudRequests,
        passed: results.every(r=> !r.error && r.starts===1 && (r.stopRequested || (r.arrivals.length>0 && r.mismatchedBuffers===0 && r.ended===r.arrivals.length && r.routes.every(v=>v==='indus')))),
        physicalSound: 'owner listening required',
      }, null, 2));
      wc.session.webRequest.onBeforeRequest(null);
      wc.reload();
      wc.once('did-finish-load', async()=>{
        await execute(`(async()=>{for(let i=0;i<50&&!document.querySelector('button[title="Settings & Audio Voices"]');i++)await new Promise(r=>setTimeout(r,100));document.querySelector('button[title="Settings & Audio Voices"]')?.click();
        for(let i=0;i<50&&!document.querySelector('[data-category="voice"]');i++)await new Promise(r=>setTimeout(r,100));
        document.querySelector('[data-category="voice"]')?.click();for(let i=0;i<50&&!document.querySelector('[data-luna-voice-selector]');i++)await new Promise(r=>setTimeout(r,100));document.querySelector('[data-luna-voice-selector]')?.scrollIntoView({block:'start'});})()`);
        fs.writeFileSync(path.join(folder, 'listening-screen.txt'), 'OPEN');
      });
    } catch(error) { fs.writeFileSync(path.join(folder, 'failed.txt'), String(error.message).slice(0,250)); wc.session.webRequest.onBeforeRequest(null); }
  });
});
require('../electron/main.cjs');
