// No personal recordings or old measurement data are shipped in the source export.
// Add only newly generated, reviewed samples locally; see docs/TESTING.md.
export interface ListeningSample {
  id: string; engine: string; text: string; file: string; durationMs: number;
  synthesisMs: number; firstAudioMs: number; engineText: string; routes: unknown[];
}
export const baseline: ListeningSample[] = [];
export const candidate: ListeningSample[] = [];
export const raw: ListeningSample[] = [];
export const originalCapture = '';
export const candidateCapture = '';
export const wavs: Record<string, string> = {};
