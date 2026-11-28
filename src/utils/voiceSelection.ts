import type { UserProfile } from '../types';
import type { SpeakOptions } from '../services/speechService';
import type { LunaVoice } from './voiceDelivery';

export function selectedLunaVoice(profile: Partial<UserProfile>): LunaVoice {
  if (['v1', 'v2', 'v3'].includes(profile.lunaVoice || '')) return profile.lunaVoice!;
  // Respect an explicitly saved cloud choice; legacy local/Auto profiles use approved Inaya.
  if (profile.voiceEngine === 'gemini') return 'v1';
  if (profile.voiceEngine === 'elevenlabs') return 'v3';
  return 'v2';
}

export function selectedVoiceOptions(profile: Partial<UserProfile>, voice = selectedLunaVoice(profile)): SpeakOptions {
  return {
    voiceEdition: voice, engine: voice === 'v1' ? 'gemini' : voice === 'v3' ? 'elevenlabs' : 'offline',
    strictProvider: voice !== 'v2', inayaOnly: voice === 'v2', localHindiEngine: 'indus-inaya',
    applyVerifiedHindiCorrections: false, applyRomanizedHindiDictionary: false,
    modelId: voice === 'v3' ? 'eleven_v4' : undefined,
    emotion: profile.voiceEmotion || 'auto',
    cloudUsageAuthorized: voice === 'v2' || profile.cloudVoiceConsent?.[voice] === true,
    voiceURI: profile.preferredVoiceURI, rate: profile.speechRate, pitch: profile.speechPitch,
  };
}
