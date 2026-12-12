import { z } from 'zod';

const baseSchema = z.object({
  DATABASE_URL: z
    .string()
    .min(1, 'DATABASE_URL is required')
    .refine((v) => /^postgres(ql)?:\/\//.test(v), 'must start with postgresql:// or postgres://'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  CORS_ORIGIN: z.string().optional(),
});

const DEFAULT_DEV_ORIGIN = 'http://localhost:5173';

export interface Env {
  DATABASE_URL: string;
  PORT: number;
  NODE_ENV: 'development' | 'test' | 'production';
  CORS_ORIGIN: string[];
}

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
  for (const k of keys) mask[k] = true;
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
  cached = parseEnv(['DATABASE_URL', 'PORT', 'NODE_ENV', 'CORS_ORIGIN']);
  return cached;
}

/** Variables safe to read without a database (used by the HTTP app). */
export function getHttpEnv(): Pick<Env, 'CORS_ORIGIN' | 'NODE_ENV'> {
  return parseEnv(['CORS_ORIGIN', 'NODE_ENV']);
}
