export {};

declare global {
  interface LunaCredentialRow {
    id: string;
    masked: string;
    status: string;
    source: 'secure-storage' | 'environment';
  }

  interface LunaCredentialSummary {
    desktop: boolean;
    secureStorageAvailable?: boolean;
    geminiKeys: LunaCredentialRow[];
    elevenLabsKeys: LunaCredentialRow[];
    hasGeminiKey: boolean;
    hasElevenLabsKey: boolean;
    hasElevenLabsVoiceId: boolean;
    elevenLabsModel: 'eleven_v4' | 'eleven_v4_turbo' | 'eleven_flash_v2_5';
    preferredTtsProvider: string;
    fallbackTtsProvider: string;
    setupComplete: boolean;
  }

  interface LunaKokoroStatus {
    available: boolean;
    state: 'not-configured' | 'stopped' | 'starting' | 'ready' | 'error';
    provider: 'kokoro-onnx';
    voice: 'hf_beta' | 'hf_alpha';
    language: 'hi-IN';
    runtime: 'local-only';
    lastGenerationMs: number | null;
    errorCategory?: string;
  }

  interface LunaKokoroAudioResult {
    mimeType: 'audio/wav';
    audio: Uint8Array;
    generationMs: number;
    durationMs: number;
    sampleRate: number;
    phonemeLength: number;
    peakAmplitude: number;
    rmsAmplitude: number;
    clippedSamples: number;
    leadingSilenceMs: number;
    trailingSilenceMs: number;
  }

  interface LunaIndusStatus {
    available: boolean;
    state: 'not-configured' | 'stopped' | 'starting' | 'ready' | 'error';
    provider: 'indus-pocket-tts';
    voice: 'Inaya';
    language: 'hi-IN / Hinglish';
    runtime: 'local-only';
    lastGenerationMs: number | null;
    firstAudioMs: number | null;
    startupMs?: number;
    errorCategory?: string;
  }

  interface LunaIndusAudioChunk {
    index: number;
    audio: Uint8Array;
    durationMs: number;
    mimeType: 'audio/wav';
  }

  interface LunaIndusSynthesisResult {
    mimeType: 'audio/wav';
    sampleRate: 24000;
    chunkCount: number;
    firstAudioMs: number;
    synthesisMs: number;
    durationMs: number;
  }

  interface LunaDesktopBridge {
    isDesktop: true;
    credentials: {
      getSummary: () => Promise<LunaCredentialSummary>;
      addKey: (provider: 'gemini' | 'elevenlabs', key: string) => Promise<LunaCredentialSummary>;
      replaceKey: (provider: 'gemini' | 'elevenlabs', id: string, key: string) => Promise<LunaCredentialSummary>;
      removeKey: (provider: 'gemini' | 'elevenlabs', id: string) => Promise<LunaCredentialSummary>;
      saveVoiceSettings: (settings: {
        voiceId?: string;
        clearManagedVoiceId?: boolean;
        model?: 'eleven_v4' | 'eleven_v4_turbo' | 'eleven_flash_v2_5';
        preferredTtsProvider?: string;
        fallbackTtsProvider?: string;
      }) => Promise<LunaCredentialSummary>;
      completeSetup: () => Promise<LunaCredentialSummary>;
      testGeminiKey: (id: string) => Promise<{
        status: string;
        message: string;
        summary: LunaCredentialSummary;
      }>;
    };
    kokoro: {
      getStatus: () => Promise<LunaKokoroStatus>;
      synthesize: (text: string, options?: {
        voice?: 'hf_beta' | 'hf_alpha';
        speed?: number;
        blendAlpha?: number;
        sentencePause?: number;
        clausePause?: number;
      }) => Promise<LunaKokoroAudioResult>;
      cancelAll: () => Promise<void>;
    };
    indus: {
      getStatus: () => Promise<LunaIndusStatus>;
      synthesize: (text: string, onChunk?: (chunk: LunaIndusAudioChunk) => void) => Promise<LunaIndusSynthesisResult>;
      cancelAll: () => Promise<void>;
    };
  }

  interface Window {
    lunaDesktop?: LunaDesktopBridge;
  }
}
