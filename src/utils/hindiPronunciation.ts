/**
 * Small, explicit romanized-Hindi dictionary used only for speech output.
 * Unknown Latin words stay English; visible chat text is never rewritten.
 * The Devanagari replacements are passed through the existing Hindi G2P path.
 */
export interface RomanizedHindiEntry {
  devanagari: string;
  intendedPronunciation: string;
  /** Loanwords and names may be converted in a Hindi sentence but cannot identify a Latin-only Hindi sentence. */
  countsAsHindiMarker?: boolean;
}

export interface VerifiedHindiSpeechCorrection {
  source: string;
  language: 'hi';
  speechRepresentation: string;
  reason: string;
  evidence: string;
}

export type SpeechLanguage = 'hi' | 'en';

export interface SpeechTextSegment {
  text: string;
  language: SpeechLanguage;
}

export type LocalHindiSpeechEngine = 'kokoro' | 'indus-inaya';
export type HinglishRoutingStrategy = 'keep-hinglish' | 'split-by-script';

export interface SpeechPreparationOptions {
  applyVerifiedHindiCorrections?: boolean;
  applyRomanizedHindiDictionary?: boolean;
  additionalVerifiedCorrections?: readonly VerifiedHindiSpeechCorrection[];
  hinglishRoutingStrategy?: HinglishRoutingStrategy;
}

export interface SpeechPreparationDecision {
  sourceText: string;
  normalizedText: string;
  detectedLanguage: 'hi' | 'en' | 'mixed' | 'unknown';
  segments: Array<SpeechTextSegment & { route: string; reason: string; corrections: string[] }>;
  tokenDecisions: SpeechTokenDecision[];
  appliedCorrections: Array<Pick<VerifiedHindiSpeechCorrection, 'source' | 'speechRepresentation' | 'reason'>>;
  reason: string;
}

export type SpeechTokenCategory =
  | 'hindi-script' | 'proper-name' | 'title' | 'acronym' | 'product-name' | 'loanword'
  | 'romanized-hindi' | 'english' | 'number' | 'expression' | 'mixed-sample' | 'punctuation';

export interface SpeechTokenDecision {
  sourceToken: string;
  speechToken: string;
  sourceLanguage: SpeechLanguage;
  category: SpeechTokenCategory;
  context: string;
  ttsMethod: string;
  intendedReading?: string;
  candidateSpeechRepresentation?: string;
  verificationStatus: 'not-required' | 'existing-rule-audio-unverified' | 'pending-owner-listening';
  reason: string;
}

export const LOCAL_VERIFIED_CORRECTIONS_KEY = 'luna-inaya-verified-pronunciations-v1';

export interface PronunciationABTestCase {
  id: string;
  label: string;
  sourceToken: string;
  expectedReading: string;
  category: SpeechTokenCategory | 'mixed-sample';
  originalText: string;
  candidateText: string;
  verificationStatus: 'pending-owner-listening';
  automaticApplication: false;
}

/** Local quality-lab material only. Candidates never enter normal speech automatically. */
export const PRONUNCIATION_AB_TEST_CASES: readonly PronunciationABTestCase[] = Object.freeze([
  Object.freeze({
    id: 'aarav-name', label: 'Aarav · name', sourceToken: 'Aarav', expectedReading: 'आरव',
    category: 'proper-name', originalText: 'Aarav, आज तुम्हारा दिन कैसा रहा?',
    candidateText: 'आरव, आज तुम्हारा दिन कैसा रहा?',
    verificationStatus: 'pending-owner-listening', automaticApplication: false,
  }),
  Object.freeze({
    id: 'ai-acronym', label: 'AI · acronym', sourceToken: 'AI', expectedReading: 'A-I',
    category: 'acronym', originalText: 'AI के बारे में बताओ।',
    candidateText: 'ए-आई के बारे में बताओ।',
    verificationStatus: 'pending-owner-listening', automaticApplication: false,
  }),
  Object.freeze({
    id: 'interest-loanword', label: 'interest · English word', sourceToken: 'interest', expectedReading: 'इंटरेस्ट',
    category: 'loanword', originalText: 'मुझे इस topic में interest है।',
    candidateText: 'मुझे इस topic में इंटरेस्ट है।',
    verificationStatus: 'pending-owner-listening', automaticApplication: false,
  }),
  Object.freeze({
    id: 'hehehe-expression', label: 'hehehe · expression', sourceToken: 'hehehe', expectedReading: 'हेहेहे',
    category: 'expression', originalText: 'अच्छा, hehehe! चलो आगे बताओ।',
    candidateText: 'अच्छा, हेहेहे! चलो आगे बताओ।',
    verificationStatus: 'pending-owner-listening', automaticApplication: false,
  }),
  Object.freeze({
    id: 'sir-title', label: 'Sir · title', sourceToken: 'Sir', expectedReading: 'सर',
    category: 'title', originalText: 'Sir, आज का test कैसा लगा?',
    candidateText: 'सर, आज का test कैसा लगा?',
    verificationStatus: 'pending-owner-listening', automaticApplication: false,
  }),
  Object.freeze({
    id: 'i-love-you-phrase', label: 'I love you · phrase', sourceToken: 'I love you', expectedReading: 'आई लव यू',
    category: 'english', originalText: 'उसने मुस्कुराकर कहा, “I love you!” फिर सब हँस पड़े।',
    candidateText: 'उसने मुस्कुराकर कहा, “आई लव यू!” फिर सब हँस पड़े।',
    verificationStatus: 'pending-owner-listening', automaticApplication: false,
  }),
  Object.freeze({
    id: 'synthetic-mixed', label: 'Synthetic · full mixed sample', sourceToken: 'Sir / Aarav / AI / I love you',
    expectedReading: 'सर / आरव / A-I / आई लव यू',
    category: 'mixed-sample',
    originalText: 'Sir, Aarav ने AI से कहा, “I love you.” यह केवल भाषा अभ्यास का काल्पनिक उदाहरण है।',
    candidateText: 'सर, आरव ने ए-आई से कहा, “आई लव यू।” यह केवल भाषा अभ्यास का काल्पनिक उदाहरण है।',
    verificationStatus: 'pending-owner-listening', automaticApplication: false,
  }),
  Object.freeze({
    id: 'english-first', label: 'English-first mixed sentence', sourceToken: 'Hello',
    expectedReading: 'हेलो', category: 'english',
    originalText: 'Hello, आज तुम्हारा दिन कैसा रहा?',
    candidateText: 'हेलो, आज तुम्हारा दिन कैसा रहा?',
    verificationStatus: 'pending-owner-listening', automaticApplication: false,
  }),
  Object.freeze({
    id: 'hindi-first', label: 'Hindi-first mixed response', sourceToken: 'Hello',
    expectedReading: 'हेलो', category: 'english',
    originalText: 'आज तुम्हारा दिन कैसा रहा? Hello!',
    candidateText: 'आज तुम्हारा दिन कैसा रहा? हेलो!',
    verificationStatus: 'pending-owner-listening', automaticApplication: false,
  }),
]);

/**
 * Corrections here are speech-only and require a real Inaya A/B listening result.
 * Keep the visible chat text and all non-Hindi routes unchanged.
 */
export const VERIFIED_HINDI_SPEECH_CORRECTIONS: readonly VerifiedHindiSpeechCorrection[] = Object.freeze([
  Object.freeze({
    source: 'LUNA 2.0',
    language: 'hi',
    speechRepresentation: 'लूना टू पॉइंट ज़ीरो',
    reason: 'The model normalizer expands the numeric version into Hindi number words, which sounds less clear for the product name.',
    evidence: 'The owner listened to both Inaya samples and preferred the explicit Devanagari phonetic candidate.',
  }),
]);

/** Applies only individually verified corrections to Hindi/Hinglish speech text. */
function readLocalVerifiedCorrections(): VerifiedHindiSpeechCorrection[] {
  try {
    if (typeof window === 'undefined') return [];
    const raw = window.localStorage.getItem(LOCAL_VERIFIED_CORRECTIONS_KEY);
    if (!raw) return [];
    const values: unknown = JSON.parse(raw);
    if (!Array.isArray(values)) return [];
    return values.filter((value): value is VerifiedHindiSpeechCorrection => Boolean(value)
      && typeof value.source === 'string' && value.source.trim().length > 0
      && typeof value.speechRepresentation === 'string' && /[\u0900-\u097F]/u.test(value.speechRepresentation)
      && value.language === 'hi' && typeof value.reason === 'string' && typeof value.evidence === 'string');
  } catch {
    return [];
  }
}

/** Saves an owner-confirmed A/B result to this app profile only; it never edits source constants. */
export function saveLocallyVerifiedHindiCorrection(correction: VerifiedHindiSpeechCorrection): void {
  if (typeof window === 'undefined') throw new Error('A local app profile is required to save a pronunciation correction.');
  const source = correction.source.trim();
  const speechRepresentation = correction.speechRepresentation.trim();
  if (!/^[A-Za-z][A-Za-z0-9 .'-]{0,79}$/.test(source) || !/[\u0900-\u097F]/u.test(speechRepresentation)) {
    throw new Error('Use a short Latin word or phrase and a Devanagari pronunciation candidate.');
  }
  const saved = readLocalVerifiedCorrections();
  const next = saved.filter((entry) => entry.source.toLocaleLowerCase() !== source.toLocaleLowerCase());
  next.push({
    source,
    language: 'hi',
    speechRepresentation,
    reason: correction.reason.trim() || 'Owner-approved after listening to the A/B speech comparison.',
    evidence: 'Owner marked the actual Inaya A/B comparison as listened to and approved in the development quality lab.',
  });
  window.localStorage.setItem(LOCAL_VERIFIED_CORRECTIONS_KEY, JSON.stringify(next.slice(-50)));
}

export function getLocalVerifiedHindiCorrections(): VerifiedHindiSpeechCorrection[] {
  return readLocalVerifiedCorrections().map((entry) => ({ ...entry }));
}

function allVerifiedCorrections(additional: readonly VerifiedHindiSpeechCorrection[] = []): VerifiedHindiSpeechCorrection[] {
  const combined = [...VERIFIED_HINDI_SPEECH_CORRECTIONS, ...readLocalVerifiedCorrections(), ...additional];
  const bySource = new Map<string, VerifiedHindiSpeechCorrection>();
  for (const entry of combined) bySource.set(entry.source.toLocaleLowerCase(), entry);
  return [...bySource.values()];
}

function correctionPattern(correction: VerifiedHindiSpeechCorrection): RegExp {
  const escapedPhrase = correction.source
    .split(/\s+/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('\\s+');
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escapedPhrase}(?=$|[^\\p{L}\\p{N}])(?!\\.\\d)`, 'giu');
}

export function findVerifiedHindiCorrections(text: string, additional: readonly VerifiedHindiSpeechCorrection[] = []): VerifiedHindiSpeechCorrection[] {
  return allVerifiedCorrections(additional).filter((correction) => correctionPattern(correction).test(text));
}

export function applyVerifiedHindiSpeechCorrections(text: string, additional: readonly VerifiedHindiSpeechCorrection[] = []): string {
  return allVerifiedCorrections(additional).reduce((prepared, correction) => {
    return prepared.replace(correctionPattern(correction), (_whole, prefix: string) => `${prefix}${correction.speechRepresentation}`);
  }, text);
}

function appendSpeechSegment(segments: SpeechTextSegment[], language: SpeechLanguage, text: string): void {
  const previous = segments[segments.length - 1];
  if (previous?.language === language) previous.text += text;
  else segments.push({ text, language });
}

function romanizedHindiMarkerCount(sentence: string): number {
  return (sentence.toLowerCase().match(/[a-z]+(?:['’][a-z]+)*/g) || [])
    .filter((word) => {
      const entry = getRomanizedHindiEntry(word);
      return entry !== null && entry.countsAsHindiMarker !== false;
    }).length;
}

function splitSentenceByScript(
  sentence: string,
  allowRomanizedHindi: boolean,
  options: SpeechPreparationOptions,
): SpeechTextSegment[] {
  const shouldApplyCorrections = options.applyVerifiedHindiCorrections === true;
  const preparedSentence = allowRomanizedHindi && shouldApplyCorrections
    ? applyVerifiedHindiSpeechCorrections(sentence, options.additionalVerifiedCorrections)
    : sentence;
  const pieces = preparedSentence.match(/[\u0900-\u097F]+|[A-Za-z]+(?:['’][A-Za-z]+)*|[^A-Za-z\u0900-\u097F]+/g) || [preparedSentence];
  const segments: SpeechTextSegment[] = [];
  let pendingPunctuation = '';
  for (const piece of pieces) {
    const isHindiScript = /[\u0900-\u097F]/.test(piece);
    const isLatinWord = /^[A-Za-z]+(?:['’][A-Za-z]+)*$/.test(piece);
    if (!isHindiScript && !isLatinWord) {
      if (segments.length) segments[segments.length - 1].text += piece;
      else pendingPunctuation += piece;
      continue;
    }

    const romanizedEntry = isLatinWord && options.applyRomanizedHindiDictionary !== false
      && (allowRomanizedHindi || isHindiScript)
      ? getRomanizedHindiEntry(piece.replace(/[’']/g, '').toLowerCase())
      : null;
    const language: SpeechLanguage = isHindiScript || romanizedEntry ? 'hi' : 'en';
    appendSpeechSegment(segments, language, `${pendingPunctuation}${romanizedEntry?.devanagari || piece}`);
    pendingPunctuation = '';
  }
  if (pendingPunctuation && segments.length) segments[segments.length - 1].text += pendingPunctuation;
  return segments;
}

/** Keeps abbreviations, decimal/version punctuation and Hindi sentence endings intact. */
export function splitSpeechSentences(text: string): string[] {
  let protectedPeriod = '\uE000';
  while (text.includes(protectedPeriod)) protectedPeriod += '\uE001';
  const protectedText = text
    .replace(/\b(?:e\.g|i\.e|mr|mrs|ms|dr|prof|sr|jr|vs|etc|no|st)\.(?=\s+[A-Za-z])/gi,
      (abbreviation) => `${abbreviation.slice(0, -1)}${protectedPeriod}`)
    .replace(/\b(?:[A-Z]\.){2,}[A-Z]\.(?=\s+[a-z])/g,
      (initialism) => `${initialism.slice(0, -1)}${protectedPeriod}`)
    .replace(/(?<=\d)\.(?=\d)|(?<=\p{L})\.(?=\p{L})/gu, protectedPeriod);
  const sentences = protectedText.match(/[^।?!。\n.]+[।?!。.\n]+|[^।?!。\n.]+$/g) || [protectedText];
  return sentences.map((sentence) => sentence.split(protectedPeriod).join('.'));
}

/** Conservative language segmentation; unknown Latin vocabulary remains English. */
export function splitSpeechTextByLanguage(text: string, options: SpeechPreparationOptions = {}): SpeechTextSegment[] {
  const normalized = normalizeSpeechUnicode(text);
  const sentences = splitSpeechSentences(normalized);
  const result: SpeechTextSegment[] = [];
  for (const sentence of sentences) {
    const hasHindiScript = /[\u0900-\u097F]/.test(sentence);
    const hasLatinScript = /[A-Za-z]/.test(sentence);
    if (!hasHindiScript && hasLatinScript && romanizedHindiMarkerCount(sentence) < 2) {
      result.push({ text: sentence.trim(), language: 'en' });
      continue;
    }
    if (!hasHindiScript && !hasLatinScript) {
      result.push({ text: sentence.trim(), language: 'hi' });
      continue;
    }
    result.push(...splitSentenceByScript(sentence, hasHindiScript || romanizedHindiMarkerCount(sentence) >= 2, options));
  }
  return result.map((segment) => ({ ...segment, text: segment.text.trim() })).filter((segment) => segment.text.length > 0);
}

/** Production default keeps a Hinglish sentence together in Inaya; split-by-script is for A/B only. */
export function splitSpeechTextForLocalHindiEngine(
  text: string,
  engine: LocalHindiSpeechEngine,
  options: SpeechPreparationOptions = {},
): SpeechTextSegment[] {
  if (engine !== 'indus-inaya') return splitSpeechTextByLanguage(text, options);
  const splitSegments = splitSpeechTextByLanguage(text, {
    ...options,
    applyVerifiedHindiCorrections: options.applyVerifiedHindiCorrections !== false,
  });
  if (options.hinglishRoutingStrategy === 'split-by-script') return splitSegments;

  const normalized = normalizeSpeechUnicode(text);
  const result: SpeechTextSegment[] = [];
  for (const sentence of splitSpeechSentences(normalized)) {
    const sentenceSegments = splitSpeechTextByLanguage(sentence, {
      ...options,
      applyVerifiedHindiCorrections: options.applyVerifiedHindiCorrections !== false,
    });
    if (!sentenceSegments.length) continue;
    if (!sentenceSegments.some((segment) => segment.language === 'hi')) {
      result.push(...sentenceSegments);
      continue;
    }
    const mixedText = sentenceSegments.map((segment) => segment.text).join(' ')
      .replace(/[ \t]+([,;:.!?।])/g, '$1')
      .replace(/[ \t]{2,}/g, ' ')
      .trim();
    if (mixedText) result.push({ text: mixedText, language: 'hi' });
  }
  return result;
}

const ACRONYM_READINGS: Readonly<Record<string, { reading: string; candidate: string }>> = Object.freeze({
  AI: { reading: 'A-I', candidate: 'ए-आई' },
  API: { reading: 'A-P-I', candidate: 'ए-पी-आई' },
  CPU: { reading: 'C-P-U', candidate: 'सी-पी-यू' },
  RAM: { reading: 'R-A-M', candidate: 'आर-ए-एम' },
  USB: { reading: 'U-S-B', candidate: 'यू-एस-बी' },
  URL: { reading: 'U-R-L', candidate: 'यू-आर-एल' },
});

const PRODUCT_NAME_TOKENS = new Set([
  'luna', 'gemini', 'electron', 'python', 'javascript', 'react', 'android',
  'windows', 'bluetooth', 'wi-fi', 'github',
]);

/** Describes source tokens separately from the sentence-level voice route. */
export function classifySpeechTokens(
  text: string,
  engine: LocalHindiSpeechEngine = 'indus-inaya',
  options: SpeechPreparationOptions = {},
): SpeechTokenDecision[] {
  const normalized = normalizeSpeechUnicode(text);
  const tokenPattern = /Wi-Fi|[\u0900-\u097F]+|[A-Za-z]+(?:['’][A-Za-z]+)*|\d+(?:[.,:/-]\d+)*%?|[^\s]/giu;
  const result: SpeechTokenDecision[] = [];

  for (const context of splitSpeechSentences(normalized)) {
    const hasHindiScript = /[\u0900-\u097F]/.test(context);
    const romanizedMarkers = romanizedHindiMarkerCount(context);
    const wordTokens = context.match(tokenPattern) || [];
    for (const sourceToken of wordTokens) {
      const lower = sourceToken.toLocaleLowerCase();
      const devanagari = /[\u0900-\u097F]/.test(sourceToken);
      const number = /^\d+(?:[.,:/-]\d+)*%?$/.test(sourceToken);
      const punctuation = /^[^\p{L}\p{N}]+$/u.test(sourceToken);
      const dictionaryEntry = /^[A-Za-z]+(?:['’][A-Za-z]+)*$/.test(sourceToken)
        ? getRomanizedHindiEntry(sourceToken.replace(/[’']/g, '').toLowerCase())
        : null;
      const dictionaryApplies = Boolean(dictionaryEntry)
        && options.applyRomanizedHindiDictionary !== false
        && (hasHindiScript || romanizedMarkers >= 2);
      const properName = lower === 'aarav';
      const acronym = ACRONYM_READINGS[sourceToken] || null;
      const productName = PRODUCT_NAME_TOKENS.has(lower);
      const repeatedExpression = /^(?:(?:ha|he)){2,}$/i.test(sourceToken);
      const category: SpeechTokenCategory = punctuation
        ? 'punctuation'
        : number ? 'number'
          : devanagari ? 'hindi-script'
            : properName ? 'proper-name'
              : acronym ? 'acronym'
                : lower === 'sir' ? 'title'
                : productName ? 'product-name'
                  : repeatedExpression ? 'expression'
                    : dictionaryEntry?.countsAsHindiMarker === false ? 'loanword'
                      : dictionaryEntry ? 'romanized-hindi'
                        : 'english';
      const sourceLanguage: SpeechLanguage = devanagari
        || (dictionaryEntry?.countsAsHindiMarker !== false && dictionaryApplies)
        ? 'hi' : 'en';
      const keepsMixedSentenceTogether = engine === 'indus-inaya'
        && options.hinglishRoutingStrategy !== 'split-by-script'
        && hasHindiScript;
      const spokenLanguage: SpeechLanguage = keepsMixedSentenceTogether
        ? 'hi'
        : sourceLanguage === 'hi' || dictionaryApplies ? 'hi' : 'en';
      const ttsMethod = spokenLanguage === 'hi'
        ? engine === 'indus-inaya' ? 'Inaya (local Hindi/Hinglish)' : 'Kokoro (local Hindi)'
        : 'Installed Windows English speech';
      const speechToken = dictionaryApplies && dictionaryEntry
        ? dictionaryEntry.devanagari : sourceToken;
      const candidateReading = properName
        ? { reading: 'आरव', candidate: 'आरव' }
        : acronym;
      const verificationStatus: SpeechTokenDecision['verificationStatus'] = dictionaryApplies
        ? 'existing-rule-audio-unverified'
        : candidateReading ? 'pending-owner-listening' : 'not-required';
      const reason = dictionaryApplies
        ? 'An existing speech-only mapping was applied; actual pronunciation remains unverified by listening.'
        : candidateReading
          ? 'A pronunciation candidate is recorded for comparison only; source spelling remains in use until owner listening approval.'
          : keepsMixedSentenceTogether && sourceLanguage === 'en'
            ? 'This Latin token is kept in the mixed sentence to avoid a voice switch; Inaya receives it unchanged.'
            : 'Source token is preserved; routing follows the complete sentence and the selected test strategy.';
      result.push({
        sourceToken,
        speechToken,
        sourceLanguage,
        category,
        context: context.trim(),
        ttsMethod,
        ...(candidateReading ? {
          intendedReading: candidateReading.reading,
          candidateSpeechRepresentation: candidateReading.candidate,
        } : {}),
        verificationStatus,
        reason,
      });
    }
  }
  return result;
}

export function prepareSpeechText(
  text: string,
  engine: LocalHindiSpeechEngine = 'indus-inaya',
  options: SpeechPreparationOptions = {},
): SpeechPreparationDecision {
  const normalizedText = normalizeSpeechUnicode(text);
  const segments = splitSpeechTextForLocalHindiEngine(normalizedText, engine, options);
  const tokenDecisions = classifySpeechTokens(normalizedText, engine, options);
  const languages = new Set(tokenDecisions
    .filter((token) => token.category !== 'punctuation' && token.category !== 'number')
    .map((token) => token.sourceLanguage));
  const detectedLanguage: SpeechPreparationDecision['detectedLanguage'] = languages.size > 1
    ? 'mixed' : languages.has('hi') ? 'hi' : languages.has('en') ? 'en' : 'unknown';
  const hindiSegments = segments.filter((segment) => segment.language === 'hi');
  const usedCorrections = hindiSegments.length
    ? findVerifiedHindiCorrections(normalizedText, options.additionalVerifiedCorrections)
      .filter((entry) => hindiSegments.some((segment) => segment.text.toLocaleLowerCase().includes(entry.speechRepresentation.toLocaleLowerCase())))
    : [];
  const detailedSegments = segments.map((segment) => {
    const corrections = usedCorrections.filter((entry) => segment.language === 'hi'
      && segment.text.toLocaleLowerCase().includes(entry.speechRepresentation.toLocaleLowerCase())).map((entry) => entry.source);
    const route = segment.language === 'hi'
      ? engine === 'indus-inaya' ? 'Inaya (local Hindi/Hinglish)' : 'Kokoro (local Hindi)'
      : 'Installed Windows English speech';
    const reason = corrections.length
      ? `Verified speech-only correction applied: ${corrections.join(', ')}.`
      : segment.language === 'en' && detectedLanguage === 'mixed'
        ? 'English text is left unchanged and sent as an English clause; unknown loanwords are not guessed.'
        : segment.language === 'hi' && /[A-Za-z]/.test(segment.text)
          ? 'Hinglish remains with the Hindi voice to preserve the existing natural mixed-language route; unverified English spellings are unchanged.'
          : 'No verified pronunciation correction matched; source wording is preserved apart from Unicode normalization and supported romanized-Hindi entries.';
    return { ...segment, route, reason, corrections };
  });
  return {
    sourceText: text,
    normalizedText,
    detectedLanguage,
    segments: detailedSegments,
    tokenDecisions,
    appliedCorrections: usedCorrections.map(({ source, speechRepresentation, reason }) => ({ source, speechRepresentation, reason })),
    reason: usedCorrections.length
      ? 'Only approved speech-only corrections were applied. Unknown words remain unchanged.'
      : 'No verified correction matched. LUNA preserves unknown words instead of inventing a pronunciation.',
  };
}

/** Bound a single uninterrupted Inaya sentence before desktop IPC. Prefer word
 * boundaries; use graphemes only for an unusually long unspaced token. */
export function boundInayaSegments(segments: SpeechTextSegment[]): SpeechTextSegment[] {
  const limit = 520;
  return segments.flatMap(segment => {
    if (segment.language !== 'hi' || segment.text.length <= limit) return [segment];
    const parts: SpeechTextSegment[] = [];
    let current = '';
    const append = (piece: string, separator: string) => {
      if (current && current.length + separator.length + piece.length > limit) {
        parts.push({ ...segment, text: current });
        current = '';
      }
      current += (current ? separator : '') + piece;
    };
    for (const word of segment.text.trim().split(/\s+/u)) {
      if (word.length <= limit) { append(word, ' '); continue; }
      const graphemes = new Intl.Segmenter('hi', { granularity: 'grapheme' });
      let separator = ' ';
      for (const { segment: cluster } of graphemes.segment(word)) {
        if (cluster.length <= limit) append(cluster, separator);
        else for (const codePoint of cluster) { append(codePoint, separator); separator = ''; }
        separator = '';
      }
    }
    if (current) parts.push({ ...segment, text: current });
    return parts;
  });
}

/** Groups adjacent Hindi chunks to preserve prosody without joining English voice segments. */
export function groupKokoroHindiSegments(segments: readonly SpeechTextSegment[], maxChars = 520): SpeechTextSegment[] {
  const grouped: SpeechTextSegment[] = [];
  for (const segment of segments) {
    const previous = grouped[grouped.length - 1];
    if (segment.language === 'hi' && previous?.language === 'hi'
      && previous.text.length + segment.text.length + 1 <= maxChars) {
      previous.text = `${previous.text.trimEnd()} ${segment.text.trimStart()}`;
    } else {
      grouped.push({ ...segment });
    }
  }
  return grouped;
}

export type KokoroDeliveryStyle =
  | 'natural' | 'warm' | 'cute' | 'playful' | 'curious' | 'happy'
  | 'excited' | 'gentle' | 'empathetic' | 'calm' | 'serious';

export interface KokoroDeliveryProfile {
  speedMultiplier: number;
  sentencePause: number;
  clausePause: number;
  description: string;
}

/** Kokoro exposes pacing and pauses, not emotion or pitch controls. */
export const KOKORO_DELIVERY_PROFILES: Readonly<Record<KokoroDeliveryStyle, KokoroDeliveryProfile>> = Object.freeze({
  natural: { speedMultiplier: 1, sentencePause: 0.25, clausePause: 0.10, description: 'Balanced default pacing' },
  warm: { speedMultiplier: 0.98, sentencePause: 0.30, clausePause: 0.12, description: 'Slightly relaxed pace and fuller pauses' },
  cute: { speedMultiplier: 1, sentencePause: 0.25, clausePause: 0.10, description: 'Natural pacing; no pitch shift is applied' },
  playful: { speedMultiplier: 1.02, sentencePause: 0.22, clausePause: 0.08, description: 'A little livelier, with shorter pauses' },
  curious: { speedMultiplier: 1, sentencePause: 0.28, clausePause: 0.11, description: 'Natural question punctuation with measured pauses' },
  happy: { speedMultiplier: 1.01, sentencePause: 0.23, clausePause: 0.09, description: 'Slightly livelier pacing' },
  excited: { speedMultiplier: 1.03, sentencePause: 0.20, clausePause: 0.08, description: 'The fastest pacing preview; not emotional acting' },
  gentle: { speedMultiplier: 0.96, sentencePause: 0.32, clausePause: 0.14, description: 'Relaxed pace and longer pauses' },
  empathetic: { speedMultiplier: 0.96, sentencePause: 0.34, clausePause: 0.15, description: 'Relaxed pacing for thoughtful text' },
  calm: { speedMultiplier: 0.94, sentencePause: 0.36, clausePause: 0.16, description: 'Slowest pacing preview' },
  serious: { speedMultiplier: 0.98, sentencePause: 0.24, clausePause: 0.09, description: 'Steady pacing; punctuation remains unchanged' },
});

export interface KokoroLocalTuning {
  version: 1;
  speed: number;
  blendAlpha: number;
  deliveryStyle: KokoroDeliveryStyle;
}

export const KOKORO_LOCAL_TUNING_KEY = 'luna-kokoro-local-tuning-v1';

export const ROMANIZED_HINDI_TTS_DICTIONARY: Readonly<Record<string, RomanizedHindiEntry>> = Object.freeze({
  aaj: { devanagari: 'आज', intendedPronunciation: 'aaj' },
  abhi: { devanagari: 'अभी', intendedPronunciation: 'abhi' },
  aap: { devanagari: 'आप', intendedPronunciation: 'aap' },
  acha: { devanagari: 'अच्छा', intendedPronunciation: 'achchhaa' },
  achha: { devanagari: 'अच्छा', intendedPronunciation: 'achchhaa' },
  achhi: { devanagari: 'अच्छी', intendedPronunciation: 'achchhee' },
  accha: { devanagari: 'अच्छा', intendedPronunciation: 'achchhaa' },
  acchi: { devanagari: 'अच्छी', intendedPronunciation: 'achchhee' },
  bahut: { devanagari: 'बहुत', intendedPronunciation: 'bahut' },
  batao: { devanagari: 'बताओ', intendedPronunciation: 'bataao' },
  bas: { devanagari: 'बस', intendedPronunciation: 'bas' },
  chalo: { devanagari: 'चलो', intendedPronunciation: 'chalo' },
  hai: { devanagari: 'है', intendedPronunciation: 'hai' },
  hain: { devanagari: 'हैं', intendedPronunciation: 'hain' },
  haan: { devanagari: 'हाँ', intendedPronunciation: 'haan' },
  ho: { devanagari: 'हो', intendedPronunciation: 'ho' },
  hoon: { devanagari: 'हूँ', intendedPronunciation: 'hoon' },
  hum: { devanagari: 'हम', intendedPronunciation: 'hum' },
  hume: { devanagari: 'हमें', intendedPronunciation: 'humein' },
  ka: { devanagari: 'का', intendedPronunciation: 'kaa' },
  kaise: { devanagari: 'कैसे', intendedPronunciation: 'kaise' },
  kaisa: { devanagari: 'कैसा', intendedPronunciation: 'kaisaa' },
  kya: { devanagari: 'क्या', intendedPronunciation: 'kyaa' },
  kyun: { devanagari: 'क्यों', intendedPronunciation: 'kyon' },
  kyu: { devanagari: 'क्यों', intendedPronunciation: 'kyon' },
  mai: { devanagari: 'मैं', intendedPronunciation: 'main' },
  main: { devanagari: 'मैं', intendedPronunciation: 'main' },
  mein: { devanagari: 'में', intendedPronunciation: 'mein' },
  mera: { devanagari: 'मेरा', intendedPronunciation: 'meraa' },
  mere: { devanagari: 'मेरे', intendedPronunciation: 'mere' },
  meri: { devanagari: 'मेरी', intendedPronunciation: 'meri' },
  mujhe: { devanagari: 'मुझे', intendedPronunciation: 'mujhe' },
  na: { devanagari: 'ना', intendedPronunciation: 'naa' },
  nahi: { devanagari: 'नहीं', intendedPronunciation: 'naheen' },
  nahin: { devanagari: 'नहीं', intendedPronunciation: 'naheen' },
  par: { devanagari: 'पर', intendedPronunciation: 'par' },
  thoda: { devanagari: 'थोड़ा', intendedPronunciation: 'thodaa' },
  thodi: { devanagari: 'थोड़ी', intendedPronunciation: 'thodee' },
  tum: { devanagari: 'तुम', intendedPronunciation: 'tum' },
  tumhe: { devanagari: 'तुम्हें', intendedPronunciation: 'tumhein' },
  tumhara: { devanagari: 'तुम्हारा', intendedPronunciation: 'tumhaaraa' },
  tumhari: { devanagari: 'तुम्हारी', intendedPronunciation: 'tumhaaree' },
  yaar: { devanagari: 'यार', intendedPronunciation: 'yaar' },
  aaram: { devanagari: 'आराम', intendedPronunciation: 'aaraam' },
  kar: { devanagari: 'कर', intendedPronunciation: 'kar' },
  karte: { devanagari: 'करते', intendedPronunciation: 'karte' },
  karna: { devanagari: 'करना', intendedPronunciation: 'karnaa' },
  karo: { devanagari: 'करो', intendedPronunciation: 'karo' },
  raha: { devanagari: 'रहा', intendedPronunciation: 'rahaa' },
  din: { devanagari: 'दिन', intendedPronunciation: 'din' },
  rahi: { devanagari: 'रही', intendedPronunciation: 'rahee' },
  rahe: { devanagari: 'रहे', intendedPronunciation: 'rahe' },
  chahiye: { devanagari: 'चाहिए', intendedPronunciation: 'chaahiye' },
  sach: { devanagari: 'सच', intendedPronunciation: 'sach' },
  suno: { devanagari: 'सुनो', intendedPronunciation: 'suno' },
  bata: { devanagari: 'बता', intendedPronunciation: 'bataa' },
  aarav: { devanagari: 'आरव', intendedPronunciation: 'aarav', countsAsHindiMarker: false },
  luna: { devanagari: 'लूना', intendedPronunciation: 'loonaa', countsAsHindiMarker: false },
  plan: { devanagari: 'प्लान', intendedPronunciation: 'plaan', countsAsHindiMarker: false },
  mood: { devanagari: 'मूड', intendedPronunciation: 'mood', countsAsHindiMarker: false },
  online: { devanagari: 'ऑनलाइन', intendedPronunciation: 'online', countsAsHindiMarker: false },
  coffee: { devanagari: 'कॉफ़ी', intendedPronunciation: 'coffee', countsAsHindiMarker: false },
  message: { devanagari: 'मैसेज', intendedPronunciation: 'message', countsAsHindiMarker: false },
});

export function getRomanizedHindiEntry(word: string): RomanizedHindiEntry | null {
  return ROMANIZED_HINDI_TTS_DICTIONARY[word.toLowerCase()] || null;
}

export function normalizeSpeechUnicode(text: string): string {
  return text.normalize('NFC');
}

export function clampKokoroSpeed(speed: number): number {
  return Math.max(0.82, Math.min(1.14, Number.isFinite(speed) ? speed : 0.98));
}

export function clampKokoroBlendAlpha(blendAlpha: number): number {
  return Math.max(0, Math.min(0.2, Number.isFinite(blendAlpha) ? blendAlpha : 0));
}

export function resolveKokoroDelivery(speed: number, style: KokoroDeliveryStyle): KokoroDeliveryProfile & { speed: number } {
  const profile = KOKORO_DELIVERY_PROFILES[style] || KOKORO_DELIVERY_PROFILES.natural;
  return { ...profile, speed: clampKokoroSpeed(speed * profile.speedMultiplier) };
}
