// Opens the selected voice after a real process restart, without any synthesis.
const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const expected = path.join(process.env.LOCALAPPDATA, 'LUNA-Sanitized-Source-Dev');
const origin = 'http://127.0.0.1:3018';
if (process.env.LUNA_SOURCE_DEV !== '1' || process.env.LUNA_DEV_USER_DATA_DIR !== expected || process.env.LUNA_DEV_SERVER_URL !== origin) throw Error('Use the isolated source launcher.');
const folder = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'luna-voice-settings-check-'));
app.once('browser-window-created', (_, window) => {
  window.webContents.once('did-finish-load', async () => {
    const wc = window.webContents;
    let blockedCloudRequests = 0;
    wc.session.webRequest.onBeforeRequest({urls:[`${origin}/api/tts*`]}, (_,done)=>{blockedCloudRequests++;done({cancel:true});});
    try {
      if (new URL(wc.getURL()).origin !== origin) throw Error('Unexpected source origin');
      const result = await wc.executeJavaScript(`(async()=>{
        for(let i=0;i<60&&!document.querySelector('button[title="Settings & Audio Voices"]');i++)await new Promise(r=>setTimeout(r,100));
        document.querySelector('button[title="Settings & Audio Voices"]')?.click();
        for(let i=0;i<60&&!document.querySelector('[data-category="voice"]');i++)await new Promise(r=>setTimeout(r,100));
        document.querySelector('[data-category="voice"]')?.click();
        for(let i=0;i<60&&!document.querySelector('[data-luna-voice-selector]');i++)await new Promise(r=>setTimeout(r,100));
        const panel=document.querySelector('[data-luna-voice-selector]');
        if(!panel)throw Error('Voice selector not visible');
        panel.scrollIntoView({block:'start'});
        const cards=[...panel.querySelectorAll('[data-voice-card]')];
        return {cards:cards.length,selected:cards.find(c=>c.querySelector('button[aria-pressed="true"]'))?.getAttribute('data-voice-card'),cloudConsentOff:cards.filter(c=>c.getAttribute('data-voice-card')!=='v2').every(c=>!c.querySelector('input[type="checkbox"]').checked),width:panel.getBoundingClientRect().width,viewport:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth};
      })()`,true);
      fs.writeFileSync(path.join(folder,'result.json'),JSON.stringify({...result,blockedCloudRequests,sourceRestart:true},null,2));
    } catch(error) {fs.writeFileSync(path.join(folder,'failed.txt'),String(error.message).slice(0,200));}
    finally {wc.session.webRequest.onBeforeRequest(null);}
  });
});
require('../electron/main.cjs');
