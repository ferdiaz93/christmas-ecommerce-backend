import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Snapshot of the real environment so every test can be restored to it.
const ORIGINAL_ENV = { ...process.env };

const VALID_DATABASE_URL = 'postgresql://user:pass@localhost:5432/db';

function setEnv(vars: Record<string, string | undefined>): void {
  for (const [key, value] of Object.entries(vars)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

/** Returns the message of the error thrown by fn; fails the test if fn does not throw. */
function thrownMessage(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    return (err as Error).message;
  }
  throw new Error('expected the function to throw, but it did not');
}

// Variables read by src/config/env.ts; these are the only ones the tests touch.
const CONFIG_KEYS = ['DATABASE_URL', 'PORT', 'NODE_ENV', 'CORS_ORIGIN'] as const;

// Each test starts from a known-good environment, independent of the developer's .env.
beforeEach(() => {
  vi.resetModules(); // getEnv() caches its result, so each test needs a fresh module.
  setEnv({
    DATABASE_URL: VALID_DATABASE_URL,
    PORT: undefined,
    NODE_ENV: 'test',
    CORS_ORIGIN: undefined,
  });
});

afterEach(() => {
  for (const key of CONFIG_KEYS) {
    if (ORIGINAL_ENV[key] === undefined) delete process.env[key];
    else process.env[key] = ORIGINAL_ENV[key];
  }
});

describe('CORS_ORIGIN validation', () => {
  it('rejects the wildcard "*" as CORS origin', async () => {
    setEnv({ CORS_ORIGIN: '*' });
    const { getHttpEnv } = await import('../src/config/env.js');

    const message = thrownMessage(() => getHttpEnv());

    expect(message).toContain('CORS_ORIGIN');
    expect(message).toMatch(/wildcard/);
  });

  it('rejects the wildcard "*" even when it is listed among other origins', async () => {
    setEnv({ CORS_ORIGIN: 'http://a.com,*' });
    const { getHttpEnv } = await import('../src/config/env.js');

    expect(() => getHttpEnv()).toThrow(/CORS_ORIGIN/);
  });

  it('splits the list and drops empty entries from a CORS_ORIGIN with stray commas', async () => {
    setEnv({ CORS_ORIGIN: 'http://a.com,,http://b.com,' });
    const { getHttpEnv } = await import('../src/config/env.js');

    expect(getHttpEnv().CORS_ORIGIN).toEqual(['http://a.com', 'http://b.com']);
  });

  it('trims spaces around each CORS origin', async () => {
    setEnv({ CORS_ORIGIN: ' http://a.com , http://b.com ' });
    const { getHttpEnv } = await import('../src/config/env.js');

    expect(getHttpEnv().CORS_ORIGIN).toEqual(['http://a.com', 'http://b.com']);
  });

  it('requires CORS_ORIGIN when NODE_ENV is production', async () => {
    setEnv({ NODE_ENV: 'production', CORS_ORIGIN: undefined });
    const { getHttpEnv } = await import('../src/config/env.js');

    const message = thrownMessage(() => getHttpEnv());

    expect(message).toContain('CORS_ORIGIN');
    expect(message).toMatch(/required in production/);
  });

  it('accepts an explicit CORS_ORIGIN when NODE_ENV is production', async () => {
    setEnv({ NODE_ENV: 'production', CORS_ORIGIN: 'https://shop.example.com' });
    const { getHttpEnv } = await import('../src/config/env.js');

    expect(getHttpEnv().CORS_ORIGIN).toEqual(['https://shop.example.com']);
  });

  it('falls back to the local dev origin when CORS_ORIGIN is not set outside production', async () => {
    setEnv({ NODE_ENV: 'development', CORS_ORIGIN: undefined });
    const { getHttpEnv } = await import('../src/config/env.js');

    expect(getHttpEnv().CORS_ORIGIN).toEqual(['http://localhost:5173']);
  });
});

describe('DATABASE_URL validation', () => {
  it('rejects a DATABASE_URL that does not start with postgres:// or postgresql://', async () => {
    setEnv({ DATABASE_URL: 'mysql://x' });
    const { getEnv } = await import('../src/config/env.js');

    const message = thrownMessage(() => getEnv());

    expect(message).toContain('DATABASE_URL');
    expect(message).toMatch(/postgresql:\/\/ or postgres:\/\//);
  });

  it('accepts a postgresql:// DATABASE_URL', async () => {
    setEnv({ DATABASE_URL: VALID_DATABASE_URL });
    const { getEnv } = await import('../src/config/env.js');

    expect(getEnv().DATABASE_URL).toBe(VALID_DATABASE_URL);
  });

  it('accepts a postgres:// DATABASE_URL', async () => {
    setEnv({ DATABASE_URL: 'postgres://user:pass@localhost:5432/db' });
    const { getEnv } = await import('../src/config/env.js');

    expect(getEnv().DATABASE_URL).toBe('postgres://user:pass@localhost:5432/db');
  });

  it('does not include the DATABASE_URL value (and its password) in the error message', async () => {
    setEnv({ DATABASE_URL: 'mysql://admin:S3cretPassw0rd@localhost:3306/shop' });
    const { getEnv } = await import('../src/config/env.js');

    const message = thrownMessage(() => getEnv());

    expect(message).toContain('DATABASE_URL');
    expect(message).not.toContain('S3cretPassw0rd');
    expect(message).not.toContain('admin:');
    expect(message).not.toContain('mysql://');
    expect(message).not.toContain('localhost');
  });

  it('rejects an invalid CORS_ORIGIN through getEnv too', async () => {
    setEnv({ CORS_ORIGIN: '*' });
    const { getEnv } = await import('../src/config/env.js');

    expect(() => getEnv()).toThrow(/CORS_ORIGIN/);
  });
});
