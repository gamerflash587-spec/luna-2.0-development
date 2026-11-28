import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';

declare global {
  namespace Express {
    interface Request {
      userId?: string;
    }
  }
}

export interface AuthContext {
  userId?: string;
}

export interface UserAuthOptions {
  supabaseUrl: string;
  environment: string;
  allowedUserIds?: readonly string[];
  verifyToken?: (token: string) => Promise<JWTPayload>;
}

export function createUserAuth(options: UserAuthOptions): RequestHandler {
  const baseUrl = options.supabaseUrl.trim().replace(/\/+$/, '');
  const issuer = `${baseUrl}/auth/v1`;
  let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;
  try {
    if (baseUrl) jwks = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
  } catch {
    // A malformed development value should fail authentication, not crash the local app.
  }
  const allowedUserIds = new Set(options.allowedUserIds || []);
  // Desktop installations are personal deployments. They still validate a
  // Supabase JWT when configured, while production hosting also applies the
  // deployment's explicit account allowlist.
  const accountRestricted = options.environment === 'production';

  return async (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!baseUrl) {
      if (!accountRestricted) {
        (req as Request & AuthContext).userId = 'local-development';
        next();
        return;
      }
      res.status(503).json({ error: 'Secure account service is not configured.' });
      return;
    }
    if (accountRestricted && allowedUserIds.size === 0) {
      res.status(503).json({ error: 'The LUNA account allowlist is not configured.' });
      return;
    }

    const authorization = req.header('authorization') || '';
    const match = authorization.match(/^Bearer\s+([A-Za-z0-9._~-]+)$/i);
    if (!match) {
      res.status(401).json({ error: 'Sign in to your LUNA account to continue.' });
      return;
    }

    try {
      const { payload } = options.verifyToken
        ? { payload: await options.verifyToken(match[1]) }
        : jwks
          ? await jwtVerify(match[1], jwks, { issuer, audience: 'authenticated', requiredClaims: ['sub', 'exp'] })
          : (() => { throw new Error('Identity provider URL is invalid.'); })();
      if (typeof payload.sub !== 'string' || payload.role !== 'authenticated') {
        res.status(401).json({ error: 'Your LUNA sign-in could not be verified.' });
        return;
      }
      if (accountRestricted && !allowedUserIds.has(payload.sub)) {
        res.status(403).json({ error: 'This account is not enabled for this LUNA deployment.' });
        return;
      }
      (req as Request & AuthContext).userId = payload.sub;
      next();
    } catch {
      res.status(401).json({ error: 'Your LUNA sign-in has expired. Sign in again and retry.' });
    }
  };
}
