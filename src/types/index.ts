export interface Message {
  id: string;
  role: 'user' | 'model' | 'system';
  content: string;
  timestamp: string;
  isStreaming?: boolean;
  isError?: boolean;
  isInterrupted?: boolean;
  isOfflineNotice?: boolean;
  isProactive?: boolean;
  suggestedAction?: {
    type: 'memory' | 'search' | 'intent';
    payload: any;
    label: string;
  };
}

export type MemoryCategory = 'preference' | 'project' | 'directive' | 'personal';

export interface MemoryItem {
  id: string;
  category: MemoryCategory;
  content: string;
  createdAt: string;
  consentConfirmed: boolean;
}

export type PersonaId = 'balanced' | 'jarvis' | 'academic' | 'engineer' | 'creator';

export interface PersonaConfig {
  id: PersonaId;
  name: string;
  subtitle: string;
  description: string;
  color: string;
  badge: string;
  systemPromptAddon: string;
}

export type LanguageMode = 'auto' | 'hinglish' | 'hindi' | 'english';

export type VoiceEngineMode = 'auto' | 'elevenlabs' | 'gemini' | 'offline' | 'webspeech';
export type ConversationStyle = 'natural' | 'playful' | 'focus' | 'calm';

export interface UserProfile {
  lunaVoice?: import('../utils/voiceDelivery').LunaVoice;
  voiceEmotion?: import('../utils/voiceDelivery').VoiceEmotion;
  cloudVoiceConsent?: { v1?: boolean; v3?: boolean };
  name: string;
  title: string;
  languageMode: LanguageMode;
  autoSpeak: boolean;
  speechRate: number;
  speechPitch: number;
  preferredVoiceURI: string;
  localHindiVoice?: 'hf_beta' | 'hf_alpha';
  localHindiEngine?: 'kokoro' | 'indus-inaya';
  isMemoryEnabled: boolean;
  keepScreenAwake: boolean;
  voiceEngine: VoiceEngineMode;
  fallbackVoiceEngine?: 'gemini' | 'offline' | 'webspeech';
  conversationStyle?: ConversationStyle;
  autoListenAfterSpeak: boolean;
  autoSendVoice: boolean;
  enableSearch: boolean;
  proactiveCompanionEnabled?: boolean;
  proactiveInactivityMinutes?: number;
  proactiveQuietHoursStart?: string;
  proactiveQuietHoursEnd?: string;
  proactiveDailyLimit?: 1 | 2;
}

export interface AudioFrequencyData {
  volume: number;
  frequencies: Uint8Array;
}
