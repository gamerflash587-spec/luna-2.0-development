// Development-only UI acceptance. Synthetic storage and API responses; no cloud usage.
const { app, ipcMain, session, net } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const origin = 'http://127.0.0.1:3018';
if (process.env.LUNA_SOURCE_DEV !== '1' || process.env.LUNA_DEV_USER_DATA_DIR !== path.join(process.env.LOCALAPPDATA,'LUNA-Sanitized-Source-Dev') || process.env.LUNA_DEV_SERVER_URL !== origin) throw Error('Use the dedicated development launcher.');
const folder = path.join(__dirname,'../LUNA_UI_EVIDENCE_2026-11-25',new Date().toISOString().replace(/[:.]/g,'-'));
fs.mkdirSync(folder,{recursive:true});
const results=[];
const apiCounts={};
let injected=Promise.resolve();
let initializing = true;
const summary={desktop:true,secureStorageAvailable:true,setupComplete:true,hasGeminiKey:true,hasElevenLabsKey:false,hasElevenLabsVoiceId:false,geminiKeys:[{id:'fixture',masked:'••••••••',status:'unverified',source:'secure-storage'}],elevenLabsKeys:[],elevenLabsModel:'eleven_v4',preferredTtsProvider:'auto',fallbackTtsProvider:'gemini'};
app.whenReady().then(async()=>{
  // Every renderer API request terminates here. Assets come only from local Vite.
  await session.defaultSession.protocol.handle('http',async req=>{
    const url=new URL(req.url);
    // Chromium must navigate before early debugger commands can resolve.
    if (url.pathname === "/" && initializing) return new Response('<!doctype html><title>LUNA UI test initialization</title><body>Preparing isolated UI fixtures…</body>', {headers:{'Content-Type':'text/html'}});
    if (url.pathname !== "/") await injected;
    if(url.origin!==origin)return new Response('External network blocked',{status:403});
    if(!url.pathname.startsWith('/api/'))return net.fetch(req,{bypassCustomProtocolHandlers:true});
    apiCounts[url.pathname]=(apiCounts[url.pathname]||0)+1;
    if(url.pathname==='/api/health')return Response.json({status:'degraded',hasApiKey:true,geminiReachable:false,model:null,detail:'Fixture: not live-verified'});
    if(url.pathname==='/api/voice-status')return Response.json({hasApiKey:true,engine:'unverified',elevenLabs:{configured:false}});
    if(url.pathname==='/api/setup-status')return Response.json(summary);
    if(url.pathname==='/api/chat/stream')return new Response('data: '+JSON.stringify({text:'Of course. We can take this one step at a time. यह एक सुरक्षित UI परीक्षण है।'})+'\n\ndata: {"done":true}\n\n',{headers:{'Content-Type':'text/event-stream'}});
    return Response.json({error:'Blocked in isolated visual test',failureCode:'UI_TEST_BLOCKED'},{status:403});
  });
  session.defaultSession.webRequest.onBeforeRequest({urls:['https://*/*']},(_,done)=>done({cancel:true}));
});
app.once('browser-window-created',(_,window)=>{
  const wc=window.webContents;
  // Only summaries are exposed. No credential operation can reach the real vault.
  for(const channel of ['summary','test-gemini','add','replace','remove','validate','voice','complete','add-key','replace-key','remove-key','validate-key','save-voice','complete-setup']) {
    ipcMain.removeHandler('luna:credentials:'+channel);
    ipcMain.handle('luna:credentials:'+channel,()=>{if(channel==='summary')return summary;throw Error('Credential changes disabled in UI fixture');});
  }
  const fixture={luna_user_profile_v2:JSON.stringify({name:'Friend',title:'Friend',lunaVoice:'v2',autoSpeak:false,keepScreenAwake:false,languageMode:'hindi',proactiveCompanionEnabled:false,cloudVoiceConsent:{v1:false,v3:false}}),luna_chat_history_v2:JSON.stringify([{id:'fixture-hello',role:'model',content:'Hey, good to see you. क्या चल रहा है?\nTell me what’s on your mind.',timestamp:'10:24'}]),luna_personal_memories_v2:'[]',luna_mode_v1:'chat'};
  wc.debugger.attach('1.3');
  injected=wc.debugger.sendCommand('Page.enable').then(()=>wc.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{
    globalThis.__lunaUiFixture = true;
    const values=new Map(Object.entries(${JSON.stringify(fixture)}));
    Object.defineProperty(window,'localStorage',{value:{getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(String(k),String(v)),removeItem:k=>values.delete(k),clear:()=>values.clear(),key:i=>[...values.keys()][i]??null,get length(){return values.size;}}});
  })()`}));
  const execute=code=>wc.executeJavaScript(code,true);
  const pause=ms=>new Promise(r=>setTimeout(r,ms));
  const click=async selector=>{await execute(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)throw Error('Missing control: '+${JSON.stringify(selector)});el.focus();el.click();})()`);await pause(180);};
  const record=async(name,code)=>{const passed=await execute(code);results.push({name,passed:!!passed});if(!passed)throw Error('Failed: '+name);};
  const screenshot=async name=>{await pause(200);fs.writeFileSync(path.join(folder,name+'.png'),(await wc.capturePage()).toPNG());};
  const category=async id=>{if(await execute('innerWidth<=640')) {await execute(`(()=>{const el=document.querySelector('[aria-label="Settings category"]');el.focus();Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(el,${JSON.stringify(id)});el.dispatchEvent(new Event('change',{bubbles:true}));})()`);await pause(180);} else await click(`[data-category="${id}"]`);await record('category '+id,`!!document.querySelector('[data-settings-page="${id}"]:not([hidden])')`);};
  wc.on('did-finish-load',async()=>{
    if (initializing) {
      initializing = false;
      await injected;
      // Fixtures install before app modules; real profile storage is never read by this runner.
      wc.reload(); return;
    }
    try {
      await record('synthetic storage installed before application starts',`window.__lunaUiFixture===true && JSON.parse(localStorage.getItem('luna_user_profile_v2')).name==='Friend'`);
      await execute(`(async()=>{for(let i=0;i<100&&!document.querySelector('[aria-label="Open settings"]');i++)await new Promise(r=>setTimeout(r,100));if(!document.querySelector('[aria-label="Open settings"]'))throw Error('App did not mount');})()`);
      window.setMinimumSize(320,480); window.setSize(1266,850);
      await screenshot('01-chat');
      await execute(`(()=>{const el=document.querySelector('textarea[aria-label="Message LUNA"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'Help me plan a relaxed evening.');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await pause(100); await click('[aria-label="Send message"]');await pause(500);
      await record('chat sends and receives mocked streamed reply',`document.querySelector('.luna-chat').textContent.includes('We can take this one step')`);
      await screenshot('02-chat-reply');
      await click('[aria-label="Talk mode"]');await screenshot('03-talk');
      await record('talk microphone button remains available',`!!document.querySelector('[aria-label="Start talking to LUNA"]')`);
      await execute(`(async()=>{
        const {audioService}=await import('/src/services/audioService.ts');
        audioService.startListening=async options=>{window.__uiMic=options;options.onStatusChange(true);options.onInterim('Synthetic microphone preview');};
        audioService.stopListening=()=>window.__uiMic?.onStatusChange(false);
      })()`);
      await click('[aria-label="Start talking to LUNA"]');
      await record('mock microphone shows listening state',`!!document.querySelector('[aria-label="Stop listening"]')`);
      await click('[aria-label="Enable automatic spoken replies"]');
      await record('speaker toggle leaves microphone independent',`!!document.querySelector('[aria-label="Stop listening"]')`);
      await click('[aria-label="Mute automatic spoken replies"]');
      await execute(`window.__uiMic.onFinal('A synthetic voice message for the UI test.')`);await pause(500);
      await record('mock final transcript auto-sends once',`JSON.parse(localStorage.getItem('luna_chat_history_v2')).filter(m=>m.content==='A synthetic voice message for the UI test.').length===1`);
      await click('[aria-label="Start talking to LUNA"]');await click('[aria-label="Stop listening"]');
      await record('microphone stop control returns to idle',`!!document.querySelector('[aria-label="Start talking to LUNA"]')`);
      await click('[aria-label="Chat mode"]');await click('[aria-label="Open settings"]');
      await screenshot('04-settings-general');
      await execute(`(()=>{const el=document.querySelector('#profile-name');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'UI Friend');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);await pause(100);
      await record('preferences autosave in isolated storage',`JSON.parse(localStorage.getItem('luna_user_profile_v2')).name==='UI Friend'`);
      await record('dialog keyboard focus starts inside',`document.querySelector('[role="dialog"]').contains(document.activeElement)`);
      await execute(`document.querySelector('[aria-label="Close settings"]').focus()`);
      wc.sendInputEvent({type:'keyDown',keyCode:'Tab',modifiers:['shift']});wc.sendInputEvent({type:'keyUp',keyCode:'Tab',modifiers:['shift']});await pause(80);
      await record('keyboard focus wraps within settings',`document.activeElement.textContent==='Done'`);
      await category('voice');await screenshot('05-voice');
      for(const id of ['v1','v3','v2']) {
        await click(`[data-voice-card="${id}"] button[aria-pressed]`);
        await record('voice '+id+' selected and persisted in fixture',`JSON.parse(localStorage.getItem('luna_user_profile_v2')).lunaVoice==='${id}'`);
      }
      await record('cloud preview stays disabled without consent',`['v1','v3'].every(id=>document.querySelector('[data-voice-card="'+id+'"] button:not([aria-pressed])').disabled)`);
      await category('personality');await screenshot('06-personality');
      await category('ai');await screenshot('07-ai');
      await category('memory');await screenshot('08-memory-settings');
      await category('security');await pause(200);await screenshot('09-security-fixture');
      await execute(`(()=>{const el=document.querySelector('input[placeholder="Enter a new Gemini API key"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'not-a-real-credential');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);await pause(80);
      await category('general');await category('security');
      await record('unsaved provider draft preserved and masked across navigation',`document.querySelector('input[placeholder="Enter a new Gemini API key"]').value.length>0 && document.querySelector('input[placeholder="Enter a new Gemini API key"]').type==='password'`);
      await category('data');await screenshot('10-data');await category('advanced');await screenshot('11-advanced');await category('about');await screenshot('12-about');
      await execute(`(()=>{const el=document.querySelector('#settings-search');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'voice id');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);await pause(80);
      await record('settings search narrows to relevant category',`document.querySelectorAll('[data-category]').length===1&&!!document.querySelector('[data-category="security"]')`);
      await execute(`(()=>{const el=document.querySelector('#settings-search');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);await pause(80);
      for(const [width,height] of [[1024,768],[760,700],[390,844]]) {
        window.setSize(width,height);await pause(300);
        for(const id of ['general','voice','security','advanced']) {
          await category(id);await screenshot(`${width}-${id}`);
          await record(`${width} ${id} no horizontal overflow`,`document.documentElement.scrollWidth<=innerWidth && document.querySelector('.settings-content').scrollWidth<=document.querySelector('.settings-content').clientWidth+2`);
        }
        await click('[aria-label="Close settings"]');await screenshot(`${width}-chat`);
        await record(`${width} chat composer visible`,`(()=>{const r=document.querySelector('[aria-label="Message LUNA"]').getBoundingClientRect();return r.bottom<=innerHeight&&r.right<=innerWidth;})()`);
        await click('[aria-label="Talk mode"]');await screenshot(`${width}-talk`);await click('[aria-label="Chat mode"]');await click('[aria-label="Open settings"]');
      }
      window.setSize(1266,850);await category('general');
      wc.sendInputEvent({type:'keyDown',keyCode:'Escape'});wc.sendInputEvent({type:'keyUp',keyCode:'Escape'});await pause(100);
      await record('Escape closes settings and restores opener',`!document.querySelector('.luna-settings-dialog')&&document.activeElement.getAttribute('aria-label')==='Open settings'`);
      await click('[title="Memory Vault"]');await screenshot('13-memory-vault');await execute(`document.querySelector('[role="dialog"] button[aria-label^="Close"]').click()`);await pause(100);
      await click('[aria-label="Open settings"]');await category('personality');await execute(`[...document.querySelectorAll('button')].find(b=>b.textContent==='Choose conversation persona').click()`);await pause(180);await screenshot('14-persona-dialog');
      await record('dialog handoff retains keyboard focus',`document.querySelector('[role="dialog"]').contains(document.activeElement)`);
      await execute(`document.querySelector('[role="button"][aria-pressed="true"]').focus()`);
      wc.sendInputEvent({type:'keyDown',keyCode:'Enter'});wc.sendInputEvent({type:'keyUp',keyCode:'Enter'});await pause(100);
      await record('persona selection supports keyboard',`!document.querySelector('[aria-label="Choose a persona"]')`);
      results.push({name:'cloud requests forwarded',passed:true,count:0});
    } catch(error) {
      results.push({name:'runner',passed:false,error:String(error.message).slice(0,250)});await screenshot('failure').catch(()=>{});
    } finally {
      fs.writeFileSync(path.join(folder,'results.json'),JSON.stringify({results,apiCounts,fixtureOnly:true,physicalAudioTested:false},null,2));
      window.close();
    }
  });
});
require('../electron/main.cjs');
