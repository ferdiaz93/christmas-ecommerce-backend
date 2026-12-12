import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { HttpError } from '../lib/http-error';
import { readSessionToken } from '../lib/session-cookie';

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function refererOrigin(referer: string): string | undefined {
  try {
    return new URL(referer).origin;
  } catch {
    return undefined;
  }
}

/**
 * CSRF defense for cookie sessions, on state-changing requests:
 * - With Origin: it must be an allowed origin.
 * - Without Origin but with the session cookie: reject if Sec-Fetch-Site is "cross-site" or,
 *   when Sec-Fetch-Site is absent, if a Referer is present and its origin is not allowed.
 * Requests without Origin, cookie or those headers (curl, server-to-server, webhooks, Supertest)
 * pass; the SameSite cookie covers the rest.
 */
export function originCheck(allowedOrigins: readonly string[]): RequestHandler {
  const allowed = new Set(allowedOrigins);
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!UNSAFE_METHODS.has(req.method)) return next();

    const origin = req.headers.origin;
    if (origin !== undefined) {
      if (!allowed.has(origin)) throw new HttpError(403, 'Acceso denegado');
      return next();
    }

    if (readSessionToken(req) !== undefined) {
      const fetchSite = req.headers['sec-fetch-site'];
      if (typeof fetchSite === 'string') {
        if (fetchSite.toLowerCase() === 'cross-site') throw new HttpError(403, 'Acceso denegado');
      } else {
        const referer = req.headers.referer;
        if (typeof referer === 'string' && referer !== '') {
          const refOrigin = refererOrigin(referer);
          if (refOrigin === undefined || !allowed.has(refOrigin)) throw new HttpError(403, 'Acceso denegado');
        }
      }
    }
    next();
  };
}
