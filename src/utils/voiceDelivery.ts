// Shared intent is independent of speaker identity and never changes chat text.
export const EMOTIONS = ['auto', 'natural', 'happy', 'excited', 'playful', 'naughty', 'teasing', 'funny', 'laughing', 'calm', 'caring', 'affectionate', 'curious', 'surprised', 'mock-angry', 'angry', 'sad', 'comforting', 'serious', 'confident', 'motivational', 'professional'] as const;
export type VoiceEmotion = typeof EMOTIONS[number];
export type LunaVoice = 'v1' | 'v2' | 'v3';
export const ORIGINAL_GEMINI_VOICE = 'Leda';
export const ORIGINAL_GEMINI_MODEL = 'gemini-3.8-flash-tts';

export function resolveEmotion(text: string, requested: unknown = 'auto'): VoiceEmotion {
  if (typeof requested === 'string' && EMOTIONS.includes(requested as VoiceEmotion) && requested !== 'auto') return requested as VoiceEmotion;
  // Conservative cues only; serious/supportive context takes precedence over enthusiasm.
  if (/\b(grief|sorry|worried|anxious|hurt)\b|परेशान|दुख|उदास|घबराओ|चिंता/.test(text.toLowerCase())) return 'caring';
  if (/\b(congratulations|amazing|wonderful)\b|बधाई|कमाल|वाह/.test(text.toLowerCase())) return 'happy';
  return 'natural';
}

const styles: Partial<Record<VoiceEmotion, string>> = {
  happy: 'bright and cheerful', excited: 'enthusiastic but not shouting', playful: 'lighthearted and playful',
  naughty: 'harmlessly mischievous', teasing: 'gentle affectionate teasing', funny: 'light conversational humour',
  laughing: 'amused, with a brief natural laugh only if appropriate', calm: 'calm and relaxed', caring: 'warm and supportive',
  affectionate: 'gently affectionate', curious: 'interested and curious', surprised: 'naturally surprised',
  'mock-angry': 'playfully annoyed, never hostile', angry: 'firm and composed, not aggressive', sad: 'gentle and empathetic',
  comforting: 'patient and reassuring', serious: 'focused and clear', confident: 'confident and composed',
  motivational: 'encouraging', professional: 'clear and respectful',
};

export function prepareVoiceDelivery(text: string, engine: LunaVoice, requested: unknown = 'auto') {
  const emotion = resolveEmotion(text, requested);
  const style = `Warm, lively, youthful adult Indian female voice; natural conversational delivery, clear pleasant tone. ${styles[emotion] || 'Follow the conversational context without exaggeration'}. Preserve the words and language; do not read directions aloud.`;
  // Only documented tags, and only where appropriate. No invented acoustic controls for Inaya.
  const tags: Partial<Record<VoiceEmotion, string>> = {
    happy: '[happy]', excited: '[excited]', playful: '[mischievously]', naughty: '[mischievously]', teasing: '[mischievously]',
    laughing: '[laughs]', curious: '[curious]', surprised: '[surprised]', angry: '[angry]', sad: '[sad]', serious: '[thoughtful]',
  };
  const tag = tags[emotion] || '';
  return { emotion, text: engine === 'v3' && tag ? `${tag} ${text}` : text,
    style: engine === 'v1' ? style : undefined, tag: engine === 'v3' ? tag : '',
    capability: engine === 'v2' ? 'Wording and punctuation only; no native emotion control.' : 'Provider delivery guidance; acoustic result requires listening.' };
}
