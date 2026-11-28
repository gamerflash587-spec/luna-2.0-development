import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SETTINGS_CATEGORIES, searchSettings } from '../src/utils/settingsNavigation';
import { TopStatusBar } from '../src/components/TopStatusBar';
import { CommandBar } from '../src/components/CommandBar';

test('settings search discovers real capabilities, supports multiple terms and empty results', () => {
  assert.equal(searchSettings(' ').length, 9);
  assert.deepEqual(searchSettings('voice id').map(x=>x.id), ['security']);
  assert.deepEqual(searchSettings('quiet hours').map(x=>x.id), ['general']);
  assert.ok(searchSettings('INAYA').some(x=>x.id === 'voice'));
  assert.deepEqual(searchSettings('nonexistent feature'), []);
  assert.equal(new Set(SETTINGS_CATEGORIES.map(x=>x.id)).size, 9);
  assert.ok(!SETTINGS_CATEGORIES.some(x=>String(x.id)==='appearance'));
});

test('header labels unverified connection honestly and keeps Chat, Talk, memory, speaker and settings', () => {
  const html = renderToStaticMarkup(React.createElement(TopStatusBar, {
    selectedVoiceLabel:'V2 · Inaya', currentPersona:'balanced', personaName:'Natural', memoryCount:3,
    autoSpeak:false, isWakeLockActive:false, connection:{state:'degraded'}, mode:'chat', accountEnabled:false, accountLabel:'',
    onToggleAutoSpeak(){},onOpenPersonaModal(){},onOpenMemoryModal(){},onOpenSettingsModal(){},onModeChange(){},onOpenAccount(){},
  }));
  for (const text of ['AI not verified','Chat mode','Talk mode','Open settings','Enable automatic spoken replies','Memory Vault, 3 memories','V2 · Inaya']) assert.ok(html.includes(text),text);
  assert.ok(!html.includes('SYS::ONLINE'));
});

test('composer provides a multiline labelled input and keyboard-accessible language select', () => {
  const html=renderToStaticMarkup(React.createElement(CommandBar, {
    inputText:'',languageMode:'hindi',isProcessing:false,isSpeaking:false,enableSearch:false,
    onInputChange(){},onSend(){},onChangeLanguageMode(){},onToggleSearch(){},onClearHistory(){},onStopSpeaking(){},
  } as any));
  assert.match(html, /<textarea[^>]+aria-label="Message LUNA"/);
  assert.match(html, /<select[^>]+aria-label="Conversation language"/);
  assert.ok(html.includes('Send message'));
});
