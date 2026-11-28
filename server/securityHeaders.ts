import type { NextFunction, Request, Response } from 'express';

export function createContentSecurityPolicy(supabaseUrl: string | undefined): string {
  let supabaseOrigin = '';
  try {
    const url = new URL(supabaseUrl || '');
    if (url.protocol === 'https:') supabaseOrigin = url.origin;
  } catch {}

  const connectSources = ["'self'", ...(supabaseOrigin ? [supabaseOrigin] : [])];
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "worker-src 'self'",
    `connect-src ${connectSources.join(' ')}`,
    "manifest-src 'self'",
  ].join('; ');
}

export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Content-Security-Policy', createContentSecurityPolicy(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  next();
}
