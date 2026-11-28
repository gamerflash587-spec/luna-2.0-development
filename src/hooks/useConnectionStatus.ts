import { useEffect, useRef, useState } from 'react';

/**
 * Honest connection status for LUNA's AI brain.
 *
 * connecting → health check in flight
 * online     → server reachable AND Gemini API key configured
 * nokey      → server reachable but GEMINI_API_KEY missing in .env.local
 * offline    → server unreachable (network down or server not started)
 *
 * Polls /api/health: every 20s while healthy, every 5s while unhealthy so
 * the app recovers automatically the moment the connection returns.
 */
export type ConnectionState = 'connecting' | 'online' | 'degraded' | 'nokey' | 'offline';

export interface ConnectionInfo {
  state: ConnectionState;
  model?: string;
  voiceEngine?: string;
  detail?: string;
}

export function useConnectionStatus(): ConnectionInfo {
  const [info, setInfo] = useState<ConnectionInfo>({ state: 'connecting' });
  const inFlight = useRef(false);
  const stateRef = useRef<ConnectionState>('connecting');

  useEffect(() => {
    let cancelled = false;

    const poll = async () => {
      if (inFlight.current) return;
      inFlight.current = true;
      try {
        const res = await fetch('/api/health?probe=0', { signal: AbortSignal.timeout(5000) });
        if (!res.ok) throw new Error(`Health check returned ${res.status}`);
        const data = await res.json();
        if (cancelled) return;
        if (data.hasApiKey && data.geminiReachable === true && data.status === 'online') {
          const next = { state: 'online' as const, model: data.model, voiceEngine: data.tts?.replicatedVoice ? 'replicated' : 'gemini' };
          stateRef.current = next.state;
          setInfo(next);
        } else if (data.hasApiKey) {
          const next = { state: 'degraded' as const, detail: data.detail || 'Gemini could not be verified' };
          stateRef.current = next.state;
          setInfo(next);
        } else {
          const next = { state: 'nokey' as const, detail: 'GEMINI_API_KEY missing in server configuration' };
          stateRef.current = next.state;
          setInfo(next);
        }
      } catch {
        if (!cancelled) {
          stateRef.current = 'offline';
          setInfo({ state: 'offline', detail: 'Server unreachable' });
        }
      } finally {
        inFlight.current = false;
      }
    };

    poll();
    const interval = setInterval(poll, 20000);
    const fastRetry = setInterval(() => {
      // While unhealthy, retry faster so recovery feels instant.
      if (stateRef.current !== 'online') void poll();
    }, 5000);
    const onOnline = () => poll();
    window.addEventListener('online', onOnline);

    return () => {
      cancelled = true;
      clearInterval(interval);
      clearInterval(fastRetry);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  return info;
}
