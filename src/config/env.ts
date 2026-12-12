import { BlockList, isIP } from 'node:net';
import express from 'express';
import { z } from 'zod';

const limitMax = (def: number) => z.coerce.number().int().min(1).max(100_000).default(def);
const limitWindow = (def: number) => z.coerce.number().int().min(1).max(24 * 60).default(def);

const baseSchema = z.object({
  DATABASE_URL: z
    .string()
    .min(1, 'DATABASE_URL is required')
    .refine((v) => /^postgres(ql)?:\/\//.test(v), 'must start with postgresql:// or postgres://'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  CORS_ORIGIN: z.string().optional(),
  COOKIE_SAMESITE: z
    .enum(['lax', 'strict', 'none'], { error: 'must be one of: lax, strict, none' })
    .default('lax'),
  RATE_LIMIT_LOGIN_FAILED_MAX: limitMax(5),
  RATE_LIMIT_LOGIN_FAILED_WINDOW_MINUTES: limitWindow(15),
  RATE_LIMIT_LOGIN_EMAIL_MAX: limitMax(30),
  RATE_LIMIT_LOGIN_EMAIL_WINDOW_MINUTES: limitWindow(15),
  RATE_LIMIT_LOGIN_IP_MAX: limitMax(50),
  RATE_LIMIT_LOGIN_IP_WINDOW_MINUTES: limitWindow(15),
  RATE_LIMIT_REGISTER_IP_MAX: limitMax(20),
  RATE_LIMIT_REGISTER_IP_WINDOW_MINUTES: limitWindow(60),
  RATE_LIMIT_CATALOG_IP_MAX: limitMax(1200),
});

const DEFAULT_DEV_ORIGIN = 'http://localhost:5173';

export interface Env {
  DATABASE_URL: string;
  PORT: number;
  NODE_ENV: 'development' | 'test' | 'production';
  CORS_ORIGIN: string[];
  /** SameSite attribute of the session cookie. "none" forces the Secure flag. */
  COOKIE_SAMESITE: 'lax' | 'strict' | 'none';
  /** Value for app.set('trust proxy'): false (default), a hop count, or a list of trusted addresses/subnets. */
  TRUST_PROXY: false | number | string;
  /** Secure flag of the session cookie. Default true (false when NODE_ENV=test). */
  COOKIE_SECURE: boolean;
  /** Failed logins per IP + normalized email in the window. */
  RATE_LIMIT_LOGIN_FAILED_MAX: number;
  RATE_LIMIT_LOGIN_FAILED_WINDOW_MINUTES: number;
  /** Failed logins per normalized email (any IP) in the window. */
  RATE_LIMIT_LOGIN_EMAIL_MAX: number;
  RATE_LIMIT_LOGIN_EMAIL_WINDOW_MINUTES: number;
  /** Successful logins per IP in the window (failed ones do not count). */
  RATE_LIMIT_LOGIN_IP_MAX: number;
  RATE_LIMIT_LOGIN_IP_WINDOW_MINUTES: number;
  /** Successful registers per IP in the window (failed ones do not count). */
  RATE_LIMIT_REGISTER_IP_MAX: number;
  RATE_LIMIT_REGISTER_IP_WINDOW_MINUTES: number;
  /** Failed responses (>= 400) per IP per minute to the public GET /products endpoints. */
  RATE_LIMIT_CATALOG_IP_MAX: number;
}

const RATE_LIMIT_KEYS = [
  'RATE_LIMIT_LOGIN_FAILED_MAX',
  'RATE_LIMIT_LOGIN_FAILED_WINDOW_MINUTES',
  'RATE_LIMIT_LOGIN_EMAIL_MAX',
  'RATE_LIMIT_LOGIN_EMAIL_WINDOW_MINUTES',
  'RATE_LIMIT_LOGIN_IP_MAX',
  'RATE_LIMIT_LOGIN_IP_WINDOW_MINUTES',
  'RATE_LIMIT_REGISTER_IP_MAX',
  'RATE_LIMIT_REGISTER_IP_WINDOW_MINUTES',
  'RATE_LIMIT_CATALOG_IP_MAX',
] as const;

type Problem = { path: string; message: string };

function formatProblems(problems: Problem[]): string {
  const lines = problems.map((p) => `  - ${p.path}: ${p.message}`).join('\n');
  return `Invalid environment configuration:\n${lines}\nSee .env.example.`;
}

function parseCorsOrigins(raw: string | undefined, nodeEnv: string): { value: string[]; problem?: Problem } {
  const entries = (raw ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0);

  if (entries.length === 0) {
    if (nodeEnv === 'production') {
      return { value: [], problem: { path: 'CORS_ORIGIN', message: 'is required in production' } };
    }
    return { value: [DEFAULT_DEV_ORIGIN] };
  }
  if (entries.includes('*')) {
    return {
      value: [],
      problem: { path: 'CORS_ORIGIN', message: 'wildcard "*" is not allowed; list explicit origins' },
    };
  }
  if (!entries.every(isValidOrigin)) {
    return {
      value: [],
      problem: {
        path: 'CORS_ORIGIN',
        message: 'entrada inválida, usá orígenes como https://ejemplo.com sin barra final',
      },
    };
  }
  return { value: entries };
}

/**
 * TRUST_PROXY: "false"/"0" -> false; positive integer -> hop count; otherwise a comma-separated
 * list of addresses, subnets or Express names (loopback, linklocal, uniquelocal).
 * Values that trust public addresses ("true", 0.0.0.0/0, ::/0, ::/7, ::ffff:0:0/96...) are rejected:
 * they let clients spoof their IP and bypass rate limits. Required (may be "false") when
 * NODE_ENV=production. Typical hop count: 2 with the frontend /api rewrite + the backend platform
 * proxy, 1 with only the platform proxy.
 */
function parseTrustProxy(
  raw: string | undefined,
  nodeEnv: string,
): { value: false | number | string; problem?: Problem } {
  const v = (raw ?? '').trim();
  if (v === '') {
    if (nodeEnv === 'production') {
      return {
        value: false,
        problem: {
          path: 'TRUST_PROXY',
          message:
            'is required in production: use the number of proxies in front of the backend (typically 2 with the frontend /api rewrite + the platform proxy, 1 with only the platform proxy; verify it on your platform) or "false" without a proxy. Too low and every client shares the frontend proxy IP; too high and clients can spoof their IP',
        },
      };
    }
    return { value: false };
  }
  if (v === 'false' || v === '0') return { value: false };
  if (/^\d+$/.test(v)) {
    const n = Number(v);
    if (n <= 32) return { value: n };
    return { value: false, problem: { path: 'TRUST_PROXY', message: 'hop count must be between 0 and 32' } };
  }
  if (v.toLowerCase() === 'true') {
    return {
      value: false,
      problem: {
        path: 'TRUST_PROXY',
        message: '"true" is not allowed; use a hop count (typically 2 with the frontend /api rewrite, 1 without) or explicit addresses',
      },
    };
  }
  const entries = v
    .split(',')
    .map((e) => e.trim())
    .filter((e) => e.length > 0);
  if (entries.length === 0 || !entries.every((e) => /^[0-9a-zA-Z.:/]+$/.test(e))) {
    return { value: false, problem: { path: 'TRUST_PROXY', message: 'invalid value' } };
  }
  const value = entries.join(',');
  const wide = entries.some(isTooWideSubnet) || entries.some(subnetCoversPublicAddress);
  const trusted = wide ? true : trustsPublicAddress(value);
  if (trusted === undefined) {
    return { value: false, problem: { path: 'TRUST_PROXY', message: 'invalid value' } };
  }
  if (trusted) {
    return {
      value: false,
      problem: {
        path: 'TRUST_PROXY',
        message:
          'trusts public addresses (e.g. 0.0.0.0/0, ::/0, ::/7 or ::ffff:0:0/96); use a hop count or narrower private subnets',
      },
    };
  }
  return { value };
}

/** Public IPv4, IPv4-mapped IPv6 and IPv6 addresses that a trust list must never trust. */
const PUBLIC_PROBE_ADDRESSES = ['8.8.8.8', '::ffff:8.8.8.8', '1.1.1.1', '::ffff:1.1.1.1', '2001:4860:4860::8888'];

/**
 * Version-independent check of a single address/CIDR entry with node:net BlockList, which compares
 * raw 128-bit IPv6 values: catches IPv6 subnets that contain the IPv4-mapped range (::/7, ::/80,
 * ::ffff:0:0/96...) even if a proxy-addr version stops matching them against IPv4 clients.
 * Names (loopback, linklocal, uniquelocal) and unparseable entries return false here.
 */
function subnetCoversPublicAddress(entry: string): boolean {
  const slash = entry.indexOf('/');
  const address = slash === -1 ? entry : entry.slice(0, slash);
  const suffix = slash === -1 ? undefined : entry.slice(slash + 1);
  const family = isIP(address);
  if (family === 0) return false;
  const type = family === 4 ? 'ipv4' : 'ipv6';
  const max = family === 4 ? 32 : 128;
  const prefix = suffix === undefined ? max : /^\d+$/.test(suffix) ? Number(suffix) : undefined;
  if (prefix === undefined) return false; // dotted netmasks are handled by isTooWideSubnet and the probe
  if (prefix < 1 || prefix > max) return true;
  const list = new BlockList();
  try {
    list.addSubnet(address, prefix, type);
  } catch {
    return false;
  }
  return PUBLIC_PROBE_ADDRESSES.some((addr) => {
    const addrFamily = isIP(addr) === 4 ? 'ipv4' : 'ipv6';
    // BlockList keeps IPv4-mapped IPv6 as raw IPv6, so also check the mapped form of each IPv4.
    if (addrFamily === 'ipv4' && list.check(`::ffff:${addr}`, 'ipv6')) return true;
    return list.check(addr, addrFamily);
  });
}

/**
 * Compiles the list exactly as Express does and checks whether it trusts a public address at hop 0.
 * Returns undefined if Express rejects the value (invalid address or subnet).
 */
function trustsPublicAddress(value: string): boolean | undefined {
  try {
    const probe = express();
    probe.set('trust proxy', value);
    const trust: unknown = probe.get('trust proxy fn');
    if (typeof trust !== 'function') return undefined;
    const fn = trust as (addr: string, i: number) => boolean;
    return PUBLIC_PROBE_ADDRESSES.some((addr) => fn(addr, 0));
  } catch {
    return undefined;
  }
}

/** Bits set in a dotted IPv4 netmask, or undefined if it is not one. */
function netmaskBits(mask: string): number | undefined {
  const parts = mask.split('.');
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255)) return undefined;
  return parts.reduce((bits, p) => bits + Number(p).toString(2).replace(/0/g, '').length, 0);
}

/**
 * True for CIDR entries that cover a huge range (0.0.0.0/0, ::/0, 0.0.0.0/0.0.0.0, ::ffff:0.0.0.0/96...).
 * Narrowest accepted: IPv4 /8 (10.0.0.0/8) and IPv6 /7 (fc00::/7, "uniquelocal").
 */
function isTooWideSubnet(entry: string): boolean {
  const slash = entry.indexOf('/');
  if (slash === -1) return false;
  const address = entry.slice(0, slash);
  const suffix = entry.slice(slash + 1);
  const bits = /^\d+$/.test(suffix) ? Number(suffix) : netmaskBits(suffix);
  if (bits === undefined) return true; // unknown mask format: refuse rather than guess
  if (!address.includes(':')) return bits < 8;
  if (/^::ffff:/i.test(address) && address.includes('.')) return bits < 96 + 8; // IPv4-mapped
  return bits < 7;
}

function parseCookieSecure(
  raw: string | undefined,
  nodeEnv: string,
  sameSite: unknown,
): { value: boolean; problem?: Problem } {
  const v = (raw ?? '').trim().toLowerCase();
  let value: boolean;
  if (v === '') value = nodeEnv !== 'test';
  else if (v === 'true') value = true;
  else if (v === 'false') value = false;
  else return { value: true, problem: { path: 'COOKIE_SECURE', message: 'must be true or false' } };

  if (!value && sameSite === 'none') {
    return {
      value,
      problem: { path: 'COOKIE_SECURE', message: 'must be true when COOKIE_SAMESITE=none' },
    };
  }
  return { value };
}

function isValidOrigin(o: string): boolean {
  try {
    const url = new URL(o);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === o;
  } catch {
    return false;
  }
}

/** Parses the given keys of process.env; throws an error listing failing variables (never values). */
function parseEnv<K extends keyof Env>(keys: readonly K[]): Pick<Env, K> {
  const mask: Record<string, true> = {};
  for (const k of keys) if (k in baseSchema.shape) mask[k] = true;
  const base = baseSchema.pick(mask as never).safeParse(process.env);

  const problems: Problem[] = [];
  let data: Record<string, unknown> = {};
  if (base.success) {
    data = { ...(base.data as Record<string, unknown>) };
  } else {
    for (const i of base.error.issues) problems.push({ path: i.path.join('.'), message: i.message });
  }

  if (keys.includes('CORS_ORIGIN' as K)) {
    const nodeEnv = process.env.NODE_ENV ?? 'development';
    const cors = parseCorsOrigins(process.env.CORS_ORIGIN, nodeEnv);
    if (cors.problem) problems.push(cors.problem);
    else data.CORS_ORIGIN = cors.value;
  }

  if (keys.includes('TRUST_PROXY' as K)) {
    const trust = parseTrustProxy(process.env.TRUST_PROXY, process.env.NODE_ENV ?? 'development');
    if (trust.problem) problems.push(trust.problem);
    else data.TRUST_PROXY = trust.value;
  }

  if (keys.includes('COOKIE_SECURE' as K)) {
    const nodeEnv = process.env.NODE_ENV ?? 'development';
    const sameSite = (process.env.COOKIE_SAMESITE ?? 'lax').trim();
    const secure = parseCookieSecure(process.env.COOKIE_SECURE, nodeEnv, sameSite);
    if (secure.problem) problems.push(secure.problem);
    else data.COOKIE_SECURE = secure.value;
  }

  if (problems.length > 0) throw new Error(formatProblems(problems));
  return data as Pick<Env, K>;
}

let cached: Env | undefined;

/**
 * Lazily validates process.env. Importing modules (e.g. app.ts in tests)
 * does not require variables; they are only checked when first needed.
 */
export function getEnv(): Env {
  if (cached) return cached;
  cached = parseEnv([
    'DATABASE_URL',
    'PORT',
    'NODE_ENV',
    'CORS_ORIGIN',
    'COOKIE_SAMESITE',
    'COOKIE_SECURE',
    'TRUST_PROXY',
    ...RATE_LIMIT_KEYS,
  ]);
  return cached;
}

/** Variables safe to read without a database (used by the HTTP app). */
export type HttpEnv = Pick<
  Env,
  | 'CORS_ORIGIN'
  | 'NODE_ENV'
  | 'COOKIE_SAMESITE'
  | 'COOKIE_SECURE'
  | 'TRUST_PROXY'
  | (typeof RATE_LIMIT_KEYS)[number]
>;

export function getHttpEnv(): HttpEnv {
  return parseEnv([
    'CORS_ORIGIN',
    'NODE_ENV',
    'COOKIE_SAMESITE',
    'COOKIE_SECURE',
    'TRUST_PROXY',
    ...RATE_LIMIT_KEYS,
  ]);
}
