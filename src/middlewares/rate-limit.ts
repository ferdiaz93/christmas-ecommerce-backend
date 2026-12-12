import { createHash } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';

const RATE_LIMIT_MESSAGE = 'Demasiados intentos, esperá unos minutos y volvé a intentar';
const CATALOG_RATE_LIMIT_MESSAGE = 'Demasiadas solicitudes, esperá un momento y volvé a intentar';

export interface RateLimitRule {
  /** Requests allowed per window. */
  max: number;
  windowMs: number;
}

/**
 * Auth limiters. Each createApp() call builds its own in-memory stores (clean counters per test app).
 * Per-IP limiters only count successful requests, so a scanner fuzzing /auth/* (400/401/409)
 * from the same IP or NAT cannot lock out a real user. Brute force is stopped by the
 * failed-attempt limiters keyed by email, which do not depend only on the (spoofable) IP.
 */
export interface AuthRateLimits {
  /** Failed logins per IP + normalized email (successful ones do not count). */
  loginPerAccount: RateLimitRule;
  /** Failed logins per normalized email, from any IP (successful ones do not count). */
  loginPerEmail: RateLimitRule;
  /** Successful logins per IP (failed ones do not count). */
  loginPerIp: RateLimitRule;
  /** Successful registers per IP (failed ones, e.g. 400/409, do not count). */
  registerPerIp: RateLimitRule;
}

/** Every limit of the app: auth plus the public catalog. */
export interface AppRateLimits extends AuthRateLimits {
  /** Failed responses (>= 400) per IP to the public GET /products endpoints (successful ones do not count). */
  catalogPerIp: RateLimitRule;
}

function clientIpKey(req: Request): string {
  // ipKeyGenerator groups IPv6 addresses by /56 so a client cannot rotate through its own prefix.
  return ipKeyGenerator(req.ip ?? '');
}

/** Normalized email from the body (trim + lowercase), or undefined if it is not a string. */
function bodyEmail(req: Request): string | undefined {
  const body: unknown = req.body;
  if (!body || typeof body !== 'object') return undefined;
  const email = (body as Record<string, unknown>).email;
  return typeof email === 'string' ? email.trim().toLowerCase() : undefined;
}

function hashEmail(email: string): string {
  return createHash('sha256').update(email).digest('hex');
}

/** IP + normalized email (hashed to keep keys bounded). Without a string email, just the IP. */
function ipAndEmailKey(req: Request): string {
  const email = bodyEmail(req);
  const ip = clientIpKey(req);
  if (email === undefined) return ip;
  return `${ip}|${hashEmail(email)}`;
}

/** Normalized email only (hashed). Only used when the body carries a string email (see skip). */
function emailKey(req: Request): string {
  return `email|${hashEmail(bodyEmail(req) ?? '')}`;
}

type Count = 'successful' | 'failed' | 'all';

function limiter(
  rule: RateLimitRule,
  keyGenerator: (req: Request) => string,
  count: Count,
  skip?: (req: Request) => boolean,
  message: string = RATE_LIMIT_MESSAGE,
): RequestHandler {
  return rateLimit({
    windowMs: rule.windowMs,
    limit: rule.max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    // Responses < 400 are "successful". A 429 (from this or a later limiter) is "failed".
    skipSuccessfulRequests: count === 'failed',
    skipFailedRequests: count === 'successful',
    keyGenerator,
    ...(skip ? { skip } : {}),
    handler: (_req, res) => {
      res.status(429).json({ error: message });
    },
  });
}

export interface AuthRateLimiters {
  /** Chain for POST /auth/login: successful per IP, then failed per IP + email, then failed per email. */
  login: RequestHandler[];
  register: RequestHandler[];
}

export function createAuthRateLimiters(limits: AuthRateLimits): AuthRateLimiters {
  return {
    login: [
      limiter(limits.loginPerIp, clientIpKey, 'successful'),
      // loginPerAccount runs before loginPerEmail on purpose: once a single IP exhausts its
      // per-account budget it is rejected here and its extra attempts never reach (nor inflate)
      // the global per-email counter, so one noisy IP cannot lock the account for everyone.
      limiter(limits.loginPerAccount, ipAndEmailKey, 'failed'),
      limiter(limits.loginPerEmail, emailKey, 'failed', (req) => bodyEmail(req) === undefined),
    ],
    register: [limiter(limits.registerPerIp, clientIpKey, 'successful')],
  };
}

/**
 * Generous per-IP limiter for the public catalog: one shared counter for list, categories and
 * detail. Only failed responses (>= 400: 404 probes, 400 fuzzing, 429) count, so normal browsing
 * never consumes it, even when many visitors share an IP (NAT, or a misconfigured TRUST_PROXY
 * that makes everyone look like the frontend proxy). Once the budget is spent, every catalog
 * request from that key gets 429 until the window resets. Only meant to slow down scanners.
 */
export function createCatalogRateLimiter(rule: RateLimitRule): RequestHandler {
  return limiter(rule, clientIpKey, 'failed', undefined, CATALOG_RATE_LIMIT_MESSAGE);
}

const REVIEW_WRITE_LIMIT: RateLimitRule = { max: 10, windowMs: 15 * 60 * 1000 };

/**
 * Caps how often one signed-in customer can publish a review. Counts every attempt, so empty
 * or repeated posts spend the same budget. Falls back to the IP when the route forgot requireAuth.
 */
export function createReviewRateLimiter(): RequestHandler {
  return limiter(REVIEW_WRITE_LIMIT, (req) => req.user?.id ?? clientIpKey(req), 'all');
}
