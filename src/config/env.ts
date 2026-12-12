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
  RATE_LIMIT_LOGIN_IP_MAX: limitMax(100),
  RATE_LIMIT_LOGIN_IP_WINDOW_MINUTES: limitWindow(15),
  RATE_LIMIT_REGISTER_IP_MAX: limitMax(30),
  RATE_LIMIT_REGISTER_IP_WINDOW_MINUTES: limitWindow(60),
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
  /** All logins (successful or not) per IP in the window. */
  RATE_LIMIT_LOGIN_IP_MAX: number;
  RATE_LIMIT_LOGIN_IP_WINDOW_MINUTES: number;
  /** All register attempts per IP in the window. */
  RATE_LIMIT_REGISTER_IP_MAX: number;
  RATE_LIMIT_REGISTER_IP_WINDOW_MINUTES: number;
}

const RATE_LIMIT_KEYS = [
  'RATE_LIMIT_LOGIN_FAILED_MAX',
  'RATE_LIMIT_LOGIN_FAILED_WINDOW_MINUTES',
  'RATE_LIMIT_LOGIN_IP_MAX',
  'RATE_LIMIT_LOGIN_IP_WINDOW_MINUTES',
  'RATE_LIMIT_REGISTER_IP_MAX',
  'RATE_LIMIT_REGISTER_IP_WINDOW_MINUTES',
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
 * Values that trust every address ("true", 0.0.0.0/0, ::/0, ...) are rejected: they let clients
 * spoof their IP and bypass rate limits. Required (may be "false") when NODE_ENV=production.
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
          message: 'is required in production: use a hop count (e.g. 1 behind Render/Railway/Fly) or "false" without a proxy',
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
      problem: { path: 'TRUST_PROXY', message: '"true" is not allowed; use a hop count (e.g. 1) or explicit addresses' },
    };
  }
  const entries = v
    .split(',')
    .map((e) => e.trim())
    .filter((e) => e.length > 0);
  if (entries.length === 0 || !entries.every((e) => /^[0-9a-zA-Z.:/]+$/.test(e))) {
    return { value: false, problem: { path: 'TRUST_PROXY', message: 'invalid value' } };
  }
  if (entries.some(isTooWideSubnet)) {
    return {
      value: false,
      problem: {
        path: 'TRUST_PROXY',
        message: 'subnet too wide (e.g. 0.0.0.0/0 or ::/0 trusts everyone); use a hop count or narrower subnets',
      },
    };
  }
  return { value: entries.join(',') };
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
