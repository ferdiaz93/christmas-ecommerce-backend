import { createHash } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';

const RATE_LIMIT_MESSAGE = 'Demasiados intentos, esperá unos minutos y volvé a intentar';
const CATALOG_RATE_LIMIT_MESSAGE = 'Demasiadas solicitudes, esperá un momento y volvé a intentar';
const REVIEW_WRITE_RATE_LIMIT_MESSAGE = 'Enviaste demasiadas reseñas, esperá unos minutos y volvé a intentar';
const CHECKOUT_RATE_LIMIT_MESSAGE = 'Iniciaste demasiadas compras, esperá unos minutos y volvé a intentar';
const PAYMENT_REFRESH_RATE_LIMIT_MESSAGE = 'Consultaste el pago demasiadas veces, esperá unos minutos y volvé a intentar';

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

/** Every limit of the app: auth, the public catalog, review writes, checkout and payments. */
export interface AppRateLimits extends AuthRateLimits {
  /** Failed responses (>= 400) per IP to the public GET /products endpoints (successful ones do not count). */
  catalogPerIp: RateLimitRule;
  /** POST /products/:idOrSlug/reviews per session user (falls back to the IP), every response counts. */
  reviewWritePerUser: RateLimitRule;
  /** POST /checkout per session user, every response counts. */
  checkoutPerUser: RateLimitRule;
  /** POST /orders/:id/refresh-payment per session user, every response counts. */
  paymentRefreshPerUser: RateLimitRule;
  /** Failed responses (>= 400) per IP to POST /payments/webhook (successful ones do not count). */
  webhookPerIp: RateLimitRule;
}

function clientIpKey(req: Request): string {
  // ipKeyGenerator groups IPv6 addresses by /56 so a client cannot rotate through its own prefix.
  return ipKeyGenerator(req.ip ?? '');
}

/** Session user id (set by requireAuth, never from input); the IP only if there is no user. */
function userOrIpKey(req: Request): string {
  return req.user ? `user|${req.user.id}` : clientIpKey(req);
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

/**
 * Limiter for publishing reviews. Mount it after requireAuth so it is keyed by the session user:
 * changing IP does not reset it, and users behind the same NAT do not share it. Every response
 * counts (201, 400, 404, 409), so a logged-in account cannot flood the endpoint with invalid bodies
 * either. Unauthenticated requests are rejected by requireAuth before reaching it.
 */
export function createReviewWriteRateLimiter(rule: RateLimitRule): RequestHandler {
  return limiter(rule, userOrIpKey, 'all', undefined, REVIEW_WRITE_RATE_LIMIT_MESSAGE);
}

/**
 * Limiter for POST /checkout, mounted after requireAuth (keyed by the session user). Every response
 * counts: each checkout creates an order and calls Mercado Pago.
 */
export function createCheckoutRateLimiter(rule: RateLimitRule): RequestHandler {
  return limiter(rule, userOrIpKey, 'all', undefined, CHECKOUT_RATE_LIMIT_MESSAGE);
}

/**
 * Limiter for POST /orders/:id/refresh-payment, mounted after requireAuth (keyed by the session user).
 * Every response counts: each request may query Mercado Pago.
 */
export function createPaymentRefreshRateLimiter(rule: RateLimitRule): RequestHandler {
  return limiter(rule, userOrIpKey, 'all', undefined, PAYMENT_REFRESH_RATE_LIMIT_MESSAGE);
}

/**
 * Per-IP limiter for the public Mercado Pago webhook. Only failed responses (401 bad signature,
 * 400, 502...) count, so genuine notifications (200) never consume it; it slows down scanners
 * probing the endpoint with forged signatures.
 */
export function createWebhookRateLimiter(rule: RateLimitRule): RequestHandler {
  return limiter(rule, clientIpKey, 'failed', undefined, CATALOG_RATE_LIMIT_MESSAGE);
}
