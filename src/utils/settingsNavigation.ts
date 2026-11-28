export const SETTINGS_CATEGORIES = [
  { id: 'general', label: 'General', description: 'Your preferences and everyday behaviour.', keywords: 'name nickname startup screen awake proactive inactivity quiet hours notifications' },
  { id: 'voice', label: 'Voice & Speech', description: 'Choose how LUNA sounds and listens.', keywords: 'inaya gemini leda elevenlabs v1 v2 v3 preview sound microphone speaker language hindi english hinglish auto send auto listen emotion' },
  { id: 'ai', label: 'AI & Models', description: 'The Gemini brain behind your conversations.', keywords: 'gemini model connection online offline status reasoning' },
  { id: 'personality', label: 'Personality', description: 'One familiar companion, a style for every moment.', keywords: 'persona gen z natural playful focus calm character' },
  { id: 'memory', label: 'Memory & Privacy', description: 'You decide what LUNA remembers.', keywords: 'memories consent preferences personal delete edit view privacy' },
  { id: 'security', label: 'Security & Permissions', description: 'Manage provider access safely.', keywords: 'api keys credentials elevenlabs voice id account sign in authentication microphone permission' },
  { id: 'data', label: 'Data & Backup', description: 'Your existing memory import and export tools.', keywords: 'backup export import json restore data' },
  { id: 'advanced', label: 'Advanced & Diagnostics', description: 'Troubleshooting and listening tools.', keywords: 'lab voice test evidence audio latency performance timing diagnostics developer debug windows pitch rate' },
  { id: 'about', label: 'About LUNA', description: 'Application details and installation help.', keywords: 'version build licence license attribution install pwa phone desktop' },
] as const;
export type SettingsCategory = typeof SETTINGS_CATEGORIES[number]['id'];
export function searchSettings(query: string) {
  const words = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  return SETTINGS_CATEGORIES.filter(item => {
    const tokens = `${item.label} ${item.description} ${item.keywords}`.toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u);
    return words.every(word => tokens.some(token => token.startsWith(word)));
  });
}
