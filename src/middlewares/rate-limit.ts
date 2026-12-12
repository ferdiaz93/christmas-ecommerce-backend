import { createHash } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';

const RATE_LIMIT_MESSAGE = 'Demasiados intentos, esperá unos minutos y volvé a intentar';

export interface RateLimitRule {
  /** Requests allowed per window. */
  max: number;
  windowMs: number;
}

/** Auth limiters. Each createApp() call builds its own in-memory stores (clean counters per test app). */
export interface AuthRateLimits {
  /** Failed logins per IP + normalized email (successful ones do not count). */
  loginPerAccount: RateLimitRule;
  /** Every login attempt per IP, successful or not. */
  loginPerIp: RateLimitRule;
  /** Every register attempt per IP. */
  registerPerIp: RateLimitRule;
}

function clientIpKey(req: Request): string {
  // ipKeyGenerator groups IPv6 addresses by /56 so a client cannot rotate through its own prefix.
  return ipKeyGenerator(req.ip ?? '');
}

/** IP + normalized email (hashed to keep keys bounded). Without a string email, just the IP. */
function ipAndEmailKey(req: Request): string {
  const body: unknown = req.body;
  const email =
    body && typeof body === 'object' && typeof (body as Record<string, unknown>).email === 'string'
      ? ((body as Record<string, unknown>).email as string).trim().toLowerCase()
      : undefined;
  const ip = clientIpKey(req);
  if (email === undefined) return ip;
  return `${ip}|${createHash('sha256').update(email).digest('hex')}`;
}

function limiter(
  rule: RateLimitRule,
  keyGenerator: (req: Request) => string,
  skipSuccessfulRequests: boolean,
): RequestHandler {
  return rateLimit({
    windowMs: rule.windowMs,
    limit: rule.max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skipSuccessfulRequests,
    keyGenerator,
    handler: (_req, res) => {
      res.status(429).json({ error: RATE_LIMIT_MESSAGE });
    },
  });
}

export interface AuthRateLimiters {
  /** Chain for POST /auth/login: global per-IP cap first, then failed attempts per IP + email. */
  login: RequestHandler[];
  register: RequestHandler[];
}

export function createAuthRateLimiters(limits: AuthRateLimits): AuthRateLimiters {
  return {
    login: [
      limiter(limits.loginPerIp, clientIpKey, false),
      limiter(limits.loginPerAccount, ipAndEmailKey, true),
    ],
    register: [limiter(limits.registerPerIp, clientIpKey, false)],
  };
}
