export type AppMode = 'chat' | 'talk';

export function resolveAppMode(search: string, savedMode: string | null): AppMode {
  const requestedMode = new URLSearchParams(search).get('mode');
  if (requestedMode === 'talk' || requestedMode === 'chat') return requestedMode;
  return savedMode === 'talk' ? 'talk' : 'chat';
}
