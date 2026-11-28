export interface PronunciationSampleMethod {
  id: 'inaya-original' | 'inaya-candidate' | 'windows-english-phrase';
  engine: 'Inaya' | 'Windows English';
  speechText: string;
  wavPath: string | null;
  wavStatus: 'requires-local-generation' | 'in-app-only';
}

export interface PronunciationCase {
  id: string;
  originalSpelling: string;
  expectedSpokenForm: string;
  language: 'Hindi' | 'English' | 'Hinglish';
  category: 'proper-name' | 'laughter' | 'English-loanword' | 'Hindi-word';
  contextExample: string;
  candidateSpelling: string | null;
  methods: PronunciationSampleMethod[];
  selectedMethod: string | null;
  ownerApproval: 'pending-listening' | 'not-required';
  regressionTestId: string;
  notes: string;
}

const audio = (id: string, variant: 'original' | 'candidate') =>
  `tests/fixtures/pronunciation-audio/inaya-wav/${id}-${variant}.wav`;

function makeComparableCase(input: {
  id: string;
  word: string;
  candidate: string;
  context: string;
  englishPhrase?: string;
  language: PronunciationCase['language'];
  category: PronunciationCase['category'];
  notes?: string;
}): PronunciationCase {
  const replace = (value: string) => input.context.replaceAll('{word}', value);
  const methods: PronunciationSampleMethod[] = [
    { id: 'inaya-original', engine: 'Inaya', speechText: replace(input.word), wavPath: audio(input.id, 'original'), wavStatus: 'requires-local-generation' },
    { id: 'inaya-candidate', engine: 'Inaya', speechText: replace(input.candidate), wavPath: audio(input.id, 'candidate'), wavStatus: 'requires-local-generation' },
  ];
  if (input.englishPhrase) methods.push({
    id: 'windows-english-phrase',
    engine: 'Windows English',
    speechText: input.englishPhrase,
    wavPath: null,
    wavStatus: 'in-app-only',
  });
  return {
    id: input.id,
    originalSpelling: input.word,
    expectedSpokenForm: input.candidate,
    language: input.language,
    category: input.category,
    contextExample: input.context.replace('{word}', input.word),
    candidateSpelling: input.candidate,
    methods,
    selectedMethod: null,
    ownerApproval: 'pending-listening',
    regressionTestId: `pronunciation-case-${input.id}`,
    notes: input.notes || 'The candidate is a test only. It is not a verified correction and is not applied to normal speech.',
  };
}

const nameCase = makeComparableCase({
  id: 'name-aarav', word: 'Aarav', candidate: 'आरव', language: 'Hinglish', category: 'proper-name',
  context: '{word}, आज तुम्हारा दिन कैसा रहा?', englishPhrase: 'Aarav, how was your day?',
  notes: 'Synthetic proper-name example: the intended reading is आरव. Compare both Inaya renderings before approving a correction.',
});

const laughterCases = [
  ['laughter-hehehe', 'hehehe', 'हेहेहे'],
  ['laughter-hahaha', 'hahaha', 'हा हा हा'],
  ['laughter-hehe', 'hehe', 'हेहे'],
  ['laughter-haha', 'haha', 'हा हा'],
].map(([id, word, candidate]) => makeComparableCase({
  id, word, candidate, language: 'Hinglish', category: 'laughter',
  context: 'अच्छा, {word}! चलो आगे बताओ।',
  notes: 'Inaya documents no nonverbal laughter control. This A/B compares literal text and a Hindi spelling only; neither proves genuine laughter.',
}));

const loanwords = [
  ['interest', 'इंटरेस्ट', 'मुझे इस topic में {word} है।', 'I am genuinely interested in this topic.'],
  ['online', 'ऑनलाइन', 'तुम अभी {word} हो?', 'Are you online right now?'],
  ['mood', 'मूड', 'आज मेरा {word} बहुत अच्छा है।', 'I am in a really good mood today.'],
  ['feature', 'फ़ीचर', 'मुझे यह नया {word} पसंद आया।', 'I really like this new feature.'],
  ['update', 'अपडेट', 'क्या app का नया {word} आ गया?', 'Did the new app update arrive?'],
  ['download', 'डाउनलोड', 'मैं इसे अभी {word} कर लूँ?', 'Should I download it now?'],
  ['upload', 'अपलोड', 'मैं यह photo {word} कर दूँ?', 'Should I upload this photo?'],
  ['message', 'मैसेज', 'तुमने मेरा {word} देखा?', 'Did you see my message?'],
  ['beautiful', 'ब्यूटिफुल', 'यह जगह बहुत {word} है।', 'This place is really beautiful.'],
  ['comfortable', 'कम्फर्टेबल', 'अब मुझे यहाँ {word} लग रहा है।', 'I feel comfortable here now.'],
  ['really', 'रियली', 'तुमने {word} अच्छा काम किया।', 'You did a really good job.'],
  ['actually', 'एक्चुअली', '{word}, मुझे यह idea पसंद है।', 'Actually, I like this idea.'],
  ['important', 'इम्पॉर्टेंट', 'यह बात मेरे लिए {word} है।', 'This is important to me.'],
  ['definitely', 'डेफिनिटली', 'मैं {word} आऊँगा।', 'I will definitely come.'],
  ['successful', 'सक्सेसफुल', 'तुम्हारा test {word} रहा।', 'Your test was successful.'],
  ['conversation', 'कन्वर्सेशन', 'हमारी {word} मुझे अच्छी लगती है।', 'I enjoy our conversation.'],
  ['microphone', 'माइक्रोफ़ोन', 'तुम्हारा {word} on है।', 'Your microphone is on.'],
  ['notification', 'नोटिफ़िकेशन', 'मुझे एक {word} आया।', 'I received a notification.'],
  ['application', 'एप्लिकेशन', 'यह {word} आसानी से चल रही है।', 'This application runs smoothly.'],
  ['software', 'सॉफ़्टवेयर', 'LUNA का {word} update हुआ है।', 'LUNA software has been updated.'],
  ['hardware', 'हार्डवेयर', 'इस computer का {word} अच्छा है।', 'This computer has good hardware.'],
].map(([word, candidate, context, englishPhrase]) => makeComparableCase({
  id: `loanword-${word}`, word, candidate, context, englishPhrase,
  language: 'Hinglish', category: 'English-loanword',
}));

const hindiWords = [
  ['आरव', 'मैंने आरव से बात की।'],
  ['धन्यवाद', 'तुम्हारी मदद के लिए धन्यवाद।'],
  ['बिल्कुल', 'बिल्कुल, मैं तुम्हारी बात समझ गई।'],
  ['ज़रूर', 'ज़रूर, मैं मदद करूँगी।'],
  ['क्योंकि', 'मैं रुकी क्योंकि मुझे सोचना था।'],
  ['सचमुच', 'यह सचमुच बहुत अच्छा है।'],
  ['खूबसूरत', 'आज का आसमान बहुत खूबसूरत है।'],
  ['मज़ेदार', 'हमारी बातचीत मज़ेदार है।'],
  ['परेशानी', 'अगर कोई परेशानी है तो बताओ।'],
  ['कोशिश', 'एक बार और कोशिश करते हैं।'],
  ['समझना', 'मैं तुम्हारी बात समझना चाहती हूँ।'],
  ['महसूस', 'तुम कैसा महसूस कर रहे हो?'],
  ['जानकारी', 'मुझे थोड़ी और जानकारी चाहिए।'],
  ['बातचीत', 'तुमसे बातचीत करके अच्छा लगता है।'],
  ['भविष्य', 'हम भविष्य की योजना बना सकते हैं।'],
  ['ज़िम्मेदारी', 'यह एक बड़ी ज़िम्मेदारी है।'],
  ['परिस्थिति', 'हर परिस्थिति में शांत रहो।'],
  ['समाधान', 'चलो, इसका समाधान ढूँढ़ते हैं।'],
].map(([word, context]) => ({
  id: `hindi-${word.normalize('NFC')}`.replace(/[^\p{L}\p{N}-]/gu, '-'),
  originalSpelling: word,
  expectedSpokenForm: word,
  language: 'Hindi' as const,
  category: 'Hindi-word' as const,
  contextExample: context,
  candidateSpelling: null,
  methods: [{ id: 'inaya-original' as const, engine: 'Inaya' as const, speechText: context, wavPath: audio(`hindi-${word.normalize('NFC')}`.replace(/[^\p{L}\p{N}-]/gu, '-'), 'original'), wavStatus: 'requires-local-generation' as const }],
  selectedMethod: 'inaya-original',
  ownerApproval: 'not-required' as const,
  regressionTestId: `pronunciation-hindi-${word}`,
  notes: 'Native Devanagari baseline; synthesis completion is not proof of correct pronunciation. Owner listening is still needed for quality claims.',
}));

export const PRONUNCIATION_CASES: readonly PronunciationCase[] = Object.freeze([
  nameCase,
  ...laughterCases,
  ...loanwords,
  ...hindiWords,
]);

export const PRONUNCIATION_DATASET_POLICY = Object.freeze({
  engine: 'Indus Pocket TTS · Inaya',
  sampleRateHz: 24000,
  referenceAudioCopied: false,
  externalAudioUpload: false,
  phonemeOrIpaOverrideSupported: false,
  inayaEmotionTagsSupported: false,
  status: 'A/B candidates remain unapproved until the owner listens and explicitly selects one.',
});
