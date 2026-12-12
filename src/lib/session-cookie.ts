import type { CookieOptions, Request, Response } from 'express';
import { SESSION_TTL_MS } from '../services/auth.service';

export const SESSION_COOKIE_NAME = 'sid';

export interface SessionCookieConfig {
  sameSite: 'lax' | 'strict' | 'none';
  /** From COOKIE_SECURE; always forced to true when sameSite is "none". */
  secure: boolean;
}

function baseOptions(config: SessionCookieConfig): CookieOptions {
  return {
    httpOnly: true,
    secure: config.secure || config.sameSite === 'none',
    sameSite: config.sameSite,
    path: '/',
  };
}

export function setSessionCookie(res: Response, token: string, config: SessionCookieConfig): void {
  res.cookie(SESSION_COOKIE_NAME, token, { ...baseOptions(config), maxAge: SESSION_TTL_MS });
}

export function clearSessionCookie(res: Response, config: SessionCookieConfig): void {
  res.clearCookie(SESSION_COOKIE_NAME, baseOptions(config));
}

/** Raw session token from the cookie, or undefined if absent or not a string. */
export function readSessionToken(req: Request): string | undefined {
  const cookies: unknown = req.cookies;
  if (!cookies || typeof cookies !== 'object') return undefined;
  const value = (cookies as Record<string, unknown>)[SESSION_COOKIE_NAME];
  return typeof value === 'string' ? value : undefined;
}
