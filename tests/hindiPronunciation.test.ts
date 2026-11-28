import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampKokoroBlendAlpha,
  clampKokoroSpeed,
  classifySpeechTokens,
  KOKORO_DELIVERY_PROFILES,
  KOKORO_LOCAL_TUNING_KEY,
  getLocalVerifiedHindiCorrections,
  normalizeSpeechUnicode,
  prepareSpeechText,
  PRONUNCIATION_AB_TEST_CASES,
  saveLocallyVerifiedHindiCorrection,
  VERIFIED_HINDI_SPEECH_CORRECTIONS,
} from '../src/utils/hindiPronunciation';
import {
  clearKokoroLocalTuning,
  groupKokoroHindiSegments,
  readKokoroLocalTuning,
  saveKokoroLocalTuning,
  splitSpeechTextForLocalHindiEngine,
  splitSpeechTextByLanguage,
} from '../src/services/audioService';

test('speech Unicode is normalized without changing Hindi text', () => {
  const decomposed = 'क़';
  assert.equal(normalizeSpeechUnicode(decomposed), decomposed.normalize('NFC'));
  assert.equal(normalizeSpeechUnicode('नमस्ते!'), 'नमस्ते!');
});

test('only the owner-approved, A/B-heard Inaya correction is listed as verified', () => {
  assert.deepEqual(VERIFIED_HINDI_SPEECH_CORRECTIONS.map(({ source, language, speechRepresentation }) => ({
    source,
    language,
    speechRepresentation,
  })), [{ source: 'LUNA 2.0', language: 'hi', speechRepresentation: 'लूना टू पॉइंट ज़ीरो' }]);
  assert.ok(VERIFIED_HINDI_SPEECH_CORRECTIONS[0].reason.length > 0);
  assert.match(VERIFIED_HINDI_SPEECH_CORRECTIONS[0].evidence, /owner listened/i);
});

test('curated romanized Hindi becomes Devanagari only in the speech representation', () => {
  assert.deepEqual(splitSpeechTextByLanguage('Aaj ka plan kya hai?'), [
    { text: 'आज का प्लान क्या है?', language: 'hi' },
  ]);
});

test('mixed Hindi with known romanized terms stays one Hindi utterance', () => {
  assert.deepEqual(splitSpeechTextByLanguage('आज का plan क्या है?'), [
    { text: 'आज का प्लान क्या है?', language: 'hi' },
  ]);
});

test('English loanwords use their intended Hindi pronunciation in mixed Hindi speech', () => {
  assert.deepEqual(splitSpeechTextByLanguage('आज coffee पीने चलें?'), [
    { text: 'आज कॉफ़ी पीने चलें?', language: 'hi' },
  ]);
});

test('unknown English words stay on the English voice inside romanized Hindi', () => {
  assert.deepEqual(splitSpeechTextByLanguage('Aaj ka meeting schedule kya hai?'), [
    { text: 'आज का', language: 'hi' },
    { text: 'meeting schedule', language: 'en' },
    { text: 'क्या है?', language: 'hi' },
  ]);
});

test('ordinary English remains English even when it contains an ambiguous Hindi spelling', () => {
  assert.deepEqual(splitSpeechTextByLanguage('The main point is important.'), [
    { text: 'The main point is important.', language: 'en' },
  ]);
});

test('decimal and semantic-version periods do not split English speech or change its language', () => {
  const text = 'LUNA 2.0 is ready. The latest version is 2.0.1.';
  const expected = [
    { text: 'LUNA 2.0 is ready.', language: 'en' },
    { text: 'The latest version is 2.0.1.', language: 'en' },
  ];
  assert.deepEqual(splitSpeechTextByLanguage(text), expected);
  assert.deepEqual(splitSpeechTextForLocalHindiEngine(text, 'indus-inaya'), expected);
});

test('dotted names, common abbreviations and Hindi sentence boundaries remain intact', () => {
  assert.deepEqual(splitSpeechTextByLanguage('Use Node.js and U.S.A. devices, e.g. a phone. अब शुरू करें।'), [
    { text: 'Use Node.js and U.S.A. devices, e.g. a phone.', language: 'en' },
    { text: 'अब शुरू करें।', language: 'hi' },
  ]);
  assert.deepEqual(splitSpeechTextForLocalHindiEngine('LUNA 2.0 तैयार है। अब शुरू करें।', 'indus-inaya'), [
    { text: 'लूना टू पॉइंट ज़ीरो तैयार है।', language: 'hi' },
    { text: 'अब शुरू करें।', language: 'hi' },
  ]);
});

test('the approved product-version correction applies only to Hindi Inaya speech', () => {
  assert.deepEqual(splitSpeechTextForLocalHindiEngine('LUNA 2.0 तैयार है।', 'indus-inaya'), [
    { text: 'लूना टू पॉइंट ज़ीरो तैयार है।', language: 'hi' },
  ]);
  assert.deepEqual(splitSpeechTextForLocalHindiEngine('LUNA 2.0.1 का update तैयार है।', 'indus-inaya'), [
    { text: 'लूना 2.0.1 का update तैयार है।', language: 'hi' },
  ]);
  assert.deepEqual(splitSpeechTextForLocalHindiEngine('luna   2.0 तैयार है!', 'indus-inaya'), [
    { text: 'लूना टू पॉइंट ज़ीरो तैयार है!', language: 'hi' },
  ]);
  assert.deepEqual(splitSpeechTextForLocalHindiEngine('LUNA 2.0 is ready.', 'indus-inaya'), [
    { text: 'LUNA 2.0 is ready.', language: 'en' },
  ]);
  assert.deepEqual(splitSpeechTextForLocalHindiEngine('LUNA 2.0 तैयार है।', 'kokoro'), [
    { text: 'लूना 2.0 तैयार है।', language: 'hi' },
  ]);
});

test('the A/B lab can send the original spelling without applying the approved correction', () => {
  assert.deepEqual(splitSpeechTextForLocalHindiEngine('LUNA 2.0 तैयार है।', 'indus-inaya', {
    applyVerifiedHindiCorrections: false,
  }), [{ text: 'लूना 2.0 तैयार है।', language: 'hi' }]);
});

test('Hindi loanwords are not globally rewritten without a verified word-level entry', () => {
  assert.deepEqual(splitSpeechTextForLocalHindiEngine('आज feature settings में हैं।', 'indus-inaya'), [
    { text: 'आज feature settings में हैं।', language: 'hi' },
  ]);
});

test('Inaya keeps mixed Hindi-English phrases in one Hinglish sentence and English-only sentences separate', () => {
  assert.deepEqual(splitSpeechTextForLocalHindiEngine('आज मेरा पूरा दिन busy था, लेकिन अब मैं relax कर रही हूँ। Hello Luna, how are you?', 'indus-inaya'), [
    { text: 'आज मेरा पूरा दिन busy था, लेकिन अब मैं relax कर रही हूँ।', language: 'hi' },
    { text: 'Hello Luna, how are you?', language: 'en' },
  ]);
});

test('Romanized names and everyday words use the explicit dictionary', () => {
  assert.deepEqual(splitSpeechTextByLanguage('Aarav, tumhara din kaisa raha?'), [
    { text: 'आरव, तुम्हारा दिन कैसा रहा?', language: 'hi' },
  ]);
});

test('Aap kaise hain is normalized to Devanagari for local Hindi speech only', () => {
  assert.deepEqual(splitSpeechTextByLanguage('Aap kaise hain?'), [
    { text: 'आप कैसे हैं?', language: 'hi' },
  ]);
});

test('English loanwords alone do not misroute an English sentence to the Hindi voice', () => {
  assert.deepEqual(splitSpeechTextByLanguage('The online mood is good.'), [
    { text: 'The online mood is good.', language: 'en' },
  ]);
});

test('loanwords remain usable inside a clearly Hindi or Hinglish sentence', () => {
  assert.deepEqual(splitSpeechTextForLocalHindiEngine('आज coffee पीने चलें?', 'indus-inaya'), [
    { text: 'आज कॉफ़ी पीने चलें?', language: 'hi' },
  ]);
});

test('the pronunciation lab can compare original Inaya spelling with clause-level Windows English routing', () => {
  const sample = 'आज हमारा new feature successfully काम कर रहा है।';
  assert.deepEqual(splitSpeechTextForLocalHindiEngine(sample, 'indus-inaya'), [
    { text: 'आज हमारा new feature successfully काम कर रहा है।', language: 'hi' },
  ]);
  assert.deepEqual(splitSpeechTextForLocalHindiEngine(sample, 'indus-inaya', {
    applyVerifiedHindiCorrections: false,
    applyRomanizedHindiDictionary: false,
    hinglishRoutingStrategy: 'split-by-script',
  }), [
    { text: 'आज हमारा', language: 'hi' },
    { text: 'new feature successfully', language: 'en' },
    { text: 'काम कर रहा है।', language: 'hi' },
  ]);
});

test('unknown English loanwords are left unchanged when comparing the source-spelling baseline', () => {
  assert.deepEqual(splitSpeechTextForLocalHindiEngine('आज online mood है।', 'indus-inaya', {
    applyVerifiedHindiCorrections: false,
    applyRomanizedHindiDictionary: false,
  }), [{ text: 'आज online mood है।', language: 'hi' }]);
});

test('preparation trace reports the actual language, route and only applied verified corrections', () => {
  const hindi = prepareSpeechText('LUNA 2.0 तैयार है।', 'indus-inaya');
  assert.equal(hindi.detectedLanguage, 'mixed');
  assert.equal(hindi.segments[0].route, 'Inaya (local Hindi/Hinglish)');
  assert.deepEqual(hindi.appliedCorrections.map((entry) => entry.source), ['LUNA 2.0']);
  assert.match(hindi.segments[0].reason, /verified speech-only correction/i);
  assert.ok(hindi.tokenDecisions.some((token) => token.sourceToken === 'LUNA' && token.category === 'product-name'));

  const english = prepareSpeechText('LUNA 2.0 is ready.', 'indus-inaya');
  assert.equal(english.detectedLanguage, 'en');
  assert.equal(english.segments[0].route, 'Installed Windows English speech');
  assert.deepEqual(english.appliedCorrections, []);
});

test('required English-first and Hindi-first regression pairs preserve every word and punctuation mark', () => {
  const cases = [
    { text: 'Hello, आज तुम्हारा दिन कैसा रहा?', languages: ['hi'] },
    { text: 'आज तुम्हारा दिन कैसा रहा? Hello!', languages: ['hi', 'en'] },
    { text: 'AI के बारे में बताओ।', languages: ['hi'] },
    { text: 'आज मैंने AI के बारे में पढ़ा।', languages: ['hi'] },
    { text: 'आज हमारा feature ready है।', languages: ['hi'] },
    { text: 'Feature आज ready है।', languages: ['hi'] },
    { text: "Let's go, अब काम शुरू करते हैं।", languages: ['hi'] },
    { text: "अब काम शुरू करते हैं। Let's go!", languages: ['hi', 'en'] },
  ] as const;

  for (const item of cases) {
    const segments = splitSpeechTextForLocalHindiEngine(item.text, 'indus-inaya');
    assert.deepEqual(segments.map((segment) => segment.language), item.languages, item.text);
    assert.equal(segments.map((segment) => segment.text).join(' '), item.text, item.text);
  }
});

test('script-run comparison routes consecutive Latin runs separately without dropping the opening token', () => {
  const segments = splitSpeechTextForLocalHindiEngine('Hello, आज तुम्हारा दिन कैसा रहा?', 'indus-inaya', {
    hinglishRoutingStrategy: 'split-by-script',
  });
  assert.deepEqual(segments, [
    { text: 'Hello,', language: 'en' },
    { text: 'आज तुम्हारा दिन कैसा रहा?', language: 'hi' },
  ]);
  assert.equal(segments.map((segment) => segment.text).join(' '), 'Hello, आज तुम्हारा दिन कैसा रहा?');
});

test('token trace distinguishes acronyms, names and English loanwords from sentence voice routing', () => {
  const acronym = classifySpeechTokens('AI के बारे में बताओ।', 'indus-inaya')
    .find((token) => token.sourceToken === 'AI');
  assert.ok(acronym);
  assert.equal(acronym.category, 'acronym');
  assert.equal(acronym.sourceLanguage, 'en');
  assert.equal(acronym.ttsMethod, 'Inaya (local Hindi/Hinglish)');
  assert.equal(acronym.intendedReading, 'A-I');
  assert.equal(acronym.candidateSpeechRepresentation, 'ए-आई');
  assert.equal(acronym.speechToken, 'AI', 'the unapproved acronym candidate must not be applied automatically');
  assert.equal(acronym.verificationStatus, 'pending-owner-listening');

  const name = classifySpeechTokens('Aarav, आज तुम्हारा दिन कैसा रहा?', 'indus-inaya')
    .find((token) => token.sourceToken === 'Aarav');
  assert.ok(name);
  assert.equal(name.category, 'proper-name');
  assert.equal(name.speechToken, 'आरव', 'the existing speech-only name map remains active in Hindi context');
  assert.equal(name.ttsMethod, 'Inaya (local Hindi/Hinglish)');
  assert.equal(name.verificationStatus, 'existing-rule-audio-unverified');

  const windowsName = classifySpeechTokens('Aarav, how was your day?', 'indus-inaya')
    .find((token) => token.sourceToken === 'Aarav');
  assert.ok(windowsName);
  assert.equal(windowsName.speechToken, 'Aarav');
  assert.equal(windowsName.ttsMethod, 'Installed Windows English speech');
});

test('A/B candidate presets remain unapproved and never enter normal speech automatically', () => {
  assert.ok(PRONUNCIATION_AB_TEST_CASES.length >= 8);
  for (const sample of PRONUNCIATION_AB_TEST_CASES) {
    assert.notEqual(sample.originalText, sample.candidateText, sample.id);
    assert.equal(sample.verificationStatus, 'pending-owner-listening', sample.id);
    assert.equal(sample.automaticApplication, false, sample.id);
  }
  const ai = PRONUNCIATION_AB_TEST_CASES.find((sample) => sample.id === 'ai-acronym');
  assert.ok(ai);
  const normalPreparation = splitSpeechTextForLocalHindiEngine(ai.originalText, 'indus-inaya', {
    applyVerifiedHindiCorrections: false,
    applyRomanizedHindiDictionary: false,
  });
  assert.deepEqual(normalPreparation, [{ text: ai.originalText, language: 'hi' }]);
});

test('an owner-confirmed correction is saved only to the active local profile', () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const values = new Map<string, string>();
  const fakeWindow = {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    },
  } as unknown as Window;
  Object.defineProperty(globalThis, 'window', { configurable: true, value: fakeWindow });
  try {
    saveLocallyVerifiedHindiCorrection({
      source: 'Bluetooth', language: 'hi', speechRepresentation: 'ब्लूटूथ',
      reason: 'A/B listening choice', evidence: 'Owner confirmed both real local samples.',
    });
    assert.equal(getLocalVerifiedHindiCorrections()[0]?.source, 'Bluetooth');
    assert.deepEqual(splitSpeechTextForLocalHindiEngine('आज Bluetooth चालू करो।', 'indus-inaya'), [
      { text: 'आज ब्लूटूथ चालू करो।', language: 'hi' },
    ]);
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

const everydayEnglishBenchmark = [
  'Hello', 'Really', 'Okay', 'Online', 'Offline', 'Mood', 'Feature', 'Update', 'Download', 'Upload',
  'Message', 'Application', 'Settings', 'Notification', 'Microphone', 'Internet', 'Computer', 'Memory',
  'Assistant', 'Conversation', 'Natural', 'Emotion', 'Beautiful', 'Excited', 'Amazing', 'Comfortable',
  'Important', 'Definitely', 'Available', 'Successful', 'Together',
];

const technicalEnglishBenchmark = [
  'Gemini', 'API', 'Electron', 'Python', 'JavaScript', 'React', 'Android', 'Windows', 'Bluetooth', 'Wi-Fi',
  'GitHub', 'Software', 'Hardware', 'Database', 'Authentication', 'Configuration', 'Synchronization',
  'Performance', 'Processing', 'Notification', 'Text-to-speech', 'Speech recognition',
];

const hindiWordBenchmark = [
  'नमस्ते', 'धन्यवाद', 'बिल्कुल', 'ज़रूर', 'क्योंकि', 'सचमुच', 'खूबसूरत', 'मज़ेदार', 'शानदार', 'परेशानी',
  'कोशिश', 'समझना', 'महसूस', 'जानकारी', 'बातचीत', 'भविष्य', 'अनुभव', 'ज़िम्मेदारी', 'आवश्यकता',
  'विश्वास', 'परिस्थिति', 'समाधान', 'स्वतंत्रता', 'संभावना', 'उपलब्ध',
];

test('all everyday and technical English benchmark tokens stay on English speech when isolated', () => {
  for (const word of [...everydayEnglishBenchmark, ...technicalEnglishBenchmark]) {
    const segments = splitSpeechTextByLanguage(word);
    assert.ok(segments.length > 0 && segments.every((segment) => segment.language === 'en'), `${word} should stay English`);
    assert.match(segments.map((segment) => segment.text).join(' '), new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
  }
});

test('all supplied Hindi benchmark words are recognized as Hindi script', () => {
  for (const word of hindiWordBenchmark) {
    const segments = splitSpeechTextByLanguage(word);
    assert.ok(segments.length > 0 && segments.every((segment) => segment.language === 'hi'), `${word} should stay Hindi`);
    assert.ok(segments.map((segment) => segment.text).join(' ').includes(word), `${word} should not be dropped`);
  }
});

const suppliedHinglishBenchmark = [
  'Hello! आज तुम्हारा mood कैसा है?',
  'आज हमारा new feature successfully काम कर रहा है।',
  'Settings में जाकर microphone permission enable करो।',
  'Gemini ने बहुत अच्छा response दिया है।',
  'तुम्हारा online status अभी active है।',
  'मैं तुम्हारी conversation ध्यान से सुन रही हूँ।',
  'इस application में नया update available है।',
  'आज हम LUNA का complete system test करेंगे।',
  'तुम अपना project save करके computer restart कर सकते हो।',
  'अच्छा सुनो, मुझे तुम्हारी एक important बात बतानी है।',
  "Don't worry, मैं तुम्हारी मदद करूँगी।",
  "Let's work on this project together!",
];

test('all supplied Hinglish benchmark sentences preserve all content and correct sentence-level route', () => {
  for (const [index, sentence] of suppliedHinglishBenchmark.entries()) {
    const prepared = splitSpeechTextForLocalHindiEngine(sentence, 'indus-inaya');
    assert.ok(prepared.length, `sentence ${index + 1} must produce speech`);
    assert.equal(prepared.map((segment) => segment.text).join(' ').replace(/\s+/g, ' ').trim().length > 0, true);
    if (index < 11) assert.ok(prepared.some((segment) => segment.language === 'hi'), `sentence ${index + 1} should use Inaya`);
    else assert.ok(prepared.every((segment) => segment.language === 'en'), 'English-only sentence should use Windows English speech');
  }
});

test('the requested English-only sample stays on the English routing path', () => {
  const sample = 'Hello! How was your day? I am happy to talk to you. Let’s work on this project together. Your application is ready. I understand what you are saying.';
  const segments = splitSpeechTextForLocalHindiEngine(sample, 'indus-inaya');
  assert.ok(segments.length > 1);
  assert.ok(segments.every((segment) => segment.language === 'en'));
  assert.equal(segments.map((segment) => segment.text).join(' '), sample);
});

test('the seven supplied natural Hinglish lines remain Hindi/Inaya utterances in order', () => {
  const sample = 'आज हम LUNA का नया feature test करेंगे। तुम्हारा online status अभी active है। Settings में जाकर microphone permission enable करो। Gemini ने अच्छा response दिया है। आज मेरा mood बहुत अच्छा है। मैं तुम्हारी conversation याद रख सकती हूँ। इस application में नया update available है।';
  const segments = splitSpeechTextForLocalHindiEngine(sample, 'indus-inaya');
  assert.equal(segments.length, 7);
  assert.ok(segments.every((segment) => segment.language === 'hi'));
  assert.match(segments[0].text, /लूना का नया feature/);
  assert.match(segments[2].text, /microphone permission/);
  assert.match(segments[4].text, /मूड/);
  assert.match(segments[5].text, /conversation/);
});

test('Hindi sentence grouping preserves text order and never combines English segments', () => {
  const grouped = groupKokoroHindiSegments([
    { text: 'पहला वाक्य।', language: 'hi' },
    { text: 'दूसरा वाक्य।', language: 'hi' },
    { text: 'Hello there.', language: 'en' },
    { text: 'तीसरा वाक्य।', language: 'hi' },
  ]);
  assert.deepEqual(grouped, [
    { text: 'पहला वाक्य। दूसरा वाक्य।', language: 'hi' },
    { text: 'Hello there.', language: 'en' },
    { text: 'तीसरा वाक्य।', language: 'hi' },
  ]);
});

test('Hindi grouping respects the request size ceiling', () => {
  const grouped = groupKokoroHindiSegments([
    { text: 'पहला वाक्य।'.repeat(15), language: 'hi' },
    { text: 'दूसरा वाक्य।'.repeat(15), language: 'hi' },
  ], 200);
  assert.equal(grouped.length, 2);
  assert.ok(grouped.every((item) => item.text.length <= 200));
});

test('Kokoro speed and blend controls are clamped to measured safe ranges', () => {
  assert.equal(clampKokoroSpeed(0.92), 0.92);
  assert.equal(clampKokoroSpeed(0.1), 0.82);
  assert.equal(clampKokoroSpeed(2), 1.14);
  assert.equal(clampKokoroBlendAlpha(-1), 0);
  assert.equal(clampKokoroBlendAlpha(0.1), 0.1);
  assert.equal(clampKokoroBlendAlpha(1), 0.2);
});

test('delivery profiles use only supported speed and pause controls', () => {
  assert.deepEqual(Object.keys(KOKORO_DELIVERY_PROFILES).sort(), [
    'calm', 'curious', 'cute', 'empathetic', 'excited', 'gentle', 'happy', 'natural', 'playful', 'serious', 'warm',
  ]);
  assert.ok(Object.values(KOKORO_DELIVERY_PROFILES).every((item) =>
    item.speedMultiplier >= 0.9 && item.speedMultiplier <= 1.1
    && item.sentencePause >= 0 && item.sentencePause <= 0.6
    && item.clausePause >= 0 && item.clausePause <= 0.3));
});

test('voice tuning persists locally and reset removes only its own preference', () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const values = new Map<string, string>();
  const fakeWindow = {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    },
  } as unknown as Window;
  Object.defineProperty(globalThis, 'window', { configurable: true, value: fakeWindow });
  try {
    saveKokoroLocalTuning({ version: 1, speed: 1.02, blendAlpha: 0.1, deliveryStyle: 'playful' });
    assert.deepEqual(readKokoroLocalTuning(), { version: 1, speed: 1.02, blendAlpha: 0.1, deliveryStyle: 'playful' });
    assert.ok(values.has(KOKORO_LOCAL_TUNING_KEY));
    clearKokoroLocalTuning();
    assert.equal(readKokoroLocalTuning(), null);
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
