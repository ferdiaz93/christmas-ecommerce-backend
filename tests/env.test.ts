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
const CONFIG_KEYS = [
  'DATABASE_URL',
  'PORT',
  'NODE_ENV',
  'CORS_ORIGIN',
  'TRUST_PROXY',
  'COOKIE_SECURE',
  'COOKIE_SAMESITE',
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

// Each test starts from a known-good environment, independent of the developer's .env.
beforeEach(() => {
  vi.resetModules(); // getEnv() caches its result, so each test needs a fresh module.
  setEnv({
    DATABASE_URL: VALID_DATABASE_URL,
    PORT: undefined,
    NODE_ENV: 'test',
    CORS_ORIGIN: undefined,
    TRUST_PROXY: undefined,
    COOKIE_SECURE: undefined,
    COOKIE_SAMESITE: undefined,
    RATE_LIMIT_LOGIN_FAILED_MAX: undefined,
    RATE_LIMIT_LOGIN_FAILED_WINDOW_MINUTES: undefined,
    RATE_LIMIT_LOGIN_EMAIL_MAX: undefined,
    RATE_LIMIT_LOGIN_EMAIL_WINDOW_MINUTES: undefined,
    RATE_LIMIT_LOGIN_IP_MAX: undefined,
    RATE_LIMIT_LOGIN_IP_WINDOW_MINUTES: undefined,
    RATE_LIMIT_REGISTER_IP_MAX: undefined,
    RATE_LIMIT_REGISTER_IP_WINDOW_MINUTES: undefined,
    RATE_LIMIT_CATALOG_IP_MAX: undefined,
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
    setEnv({ NODE_ENV: 'production', CORS_ORIGIN: 'https://shop.example.com', TRUST_PROXY: '1' });
    const { getHttpEnv } = await import('../src/config/env.js');

    expect(getHttpEnv().CORS_ORIGIN).toEqual(['https://shop.example.com']);
  });

  it('falls back to the local dev origin when CORS_ORIGIN is not set outside production', async () => {
    setEnv({ NODE_ENV: 'development', CORS_ORIGIN: undefined });
    const { getHttpEnv } = await import('../src/config/env.js');

    expect(getHttpEnv().CORS_ORIGIN).toEqual(['http://localhost:5173']);
  });
});

describe('COOKIE_SECURE validation', () => {
  it('defaults to true outside test (NODE_ENV=development)', async () => {
    setEnv({ NODE_ENV: 'development' });
    const { getHttpEnv } = await import('../src/config/env.js');

    expect(getHttpEnv().COOKIE_SECURE).toBe(true);
  });

  it('defaults to false when NODE_ENV is test', async () => {
    setEnv({ NODE_ENV: 'test' });
    const { getHttpEnv } = await import('../src/config/env.js');

    expect(getHttpEnv().COOKIE_SECURE).toBe(false);
  });

  it('accepts an explicit "false"', async () => {
    setEnv({ NODE_ENV: 'development', COOKIE_SECURE: 'false' });
    const { getHttpEnv } = await import('../src/config/env.js');

    expect(getHttpEnv().COOKIE_SECURE).toBe(false);
  });

  it('rejects an invalid value such as "yes"', async () => {
    setEnv({ COOKIE_SECURE: 'yes' });
    const { getHttpEnv } = await import('../src/config/env.js');

    expect(thrownMessage(() => getHttpEnv())).toContain('COOKIE_SECURE');
  });

  it('rejects COOKIE_SAMESITE=none together with COOKIE_SECURE=false', async () => {
    setEnv({ COOKIE_SAMESITE: 'none', COOKIE_SECURE: 'false' });
    const { getHttpEnv } = await import('../src/config/env.js');

    expect(thrownMessage(() => getHttpEnv())).toContain('COOKIE_SECURE');
  });
});

describe('TRUST_PROXY validation', () => {
  it('is required when NODE_ENV is production', async () => {
    setEnv({ NODE_ENV: 'production', CORS_ORIGIN: 'https://shop.example.com', TRUST_PROXY: undefined });
    const { getHttpEnv } = await import('../src/config/env.js');

    const message = thrownMessage(() => getHttpEnv());

    expect(message).toContain('TRUST_PROXY');
    expect(message).toMatch(/required in production/);
  });

  it('accepts an explicit "false" in production', async () => {
    setEnv({ NODE_ENV: 'production', CORS_ORIGIN: 'https://shop.example.com', TRUST_PROXY: 'false' });
    const { getHttpEnv } = await import('../src/config/env.js');

    expect(getHttpEnv().TRUST_PROXY).toBe(false);
  });

  it('accepts a hop count of "1" in production', async () => {
    setEnv({ NODE_ENV: 'production', CORS_ORIGIN: 'https://shop.example.com', TRUST_PROXY: '1' });
    const { getHttpEnv } = await import('../src/config/env.js');

    expect(getHttpEnv().TRUST_PROXY).toBe(1);
  });

  for (const value of ['true', 'TRUE', '0.0.0.0/0', '::/0']) {
    it(`rejects the value "${value}" because it trusts every address`, async () => {
      setEnv({ TRUST_PROXY: value });
      const { getHttpEnv } = await import('../src/config/env.js');

      expect(thrownMessage(() => getHttpEnv())).toContain('TRUST_PROXY');
    });
  }

  for (const value of ['::/7', '::/80', '::ffff:0:0/96', '128.0.0.0/1', '8.8.8.8']) {
    it(`rejects the value "${value}" because it trusts public addresses`, async () => {
      setEnv({ TRUST_PROXY: value });
      const { getHttpEnv } = await import('../src/config/env.js');

      expect(thrownMessage(() => getHttpEnv())).toContain('TRUST_PROXY');
    });
  }

  it('accepts the hop count "2"', async () => {
    setEnv({ TRUST_PROXY: '2' });
    const { getHttpEnv } = await import('../src/config/env.js');

    expect(getHttpEnv().TRUST_PROXY).toBe(2);
  });

  for (const value of ['fc00::/7', 'loopback, linklocal, uniquelocal']) {
    it(`accepts the private list "${value}"`, async () => {
      setEnv({ TRUST_PROXY: value });
      const { getHttpEnv } = await import('../src/config/env.js');

      expect(() => getHttpEnv()).not.toThrow();
      expect(typeof getHttpEnv().TRUST_PROXY).toBe('string');
    });
  }

  for (const value of ['loopback', '10.0.0.0/8']) {
    it(`accepts the value "${value}"`, async () => {
      setEnv({ TRUST_PROXY: value });
      const { getHttpEnv } = await import('../src/config/env.js');

      expect(getHttpEnv().TRUST_PROXY).toBe(value);
    });
  }
});

describe('RATE_LIMIT_LOGIN_EMAIL validation', () => {
  it('uses the defaults 30 attempts / 15 minutes when unset', async () => {
    const { getHttpEnv } = await import('../src/config/env.js');
    const env = getHttpEnv();

    expect(env.RATE_LIMIT_LOGIN_EMAIL_MAX).toBe(30);
    expect(env.RATE_LIMIT_LOGIN_EMAIL_WINDOW_MINUTES).toBe(15);
  });

  it('respects valid RATE_LIMIT_LOGIN_EMAIL_MAX and _WINDOW_MINUTES values', async () => {
    setEnv({ RATE_LIMIT_LOGIN_EMAIL_MAX: '7', RATE_LIMIT_LOGIN_EMAIL_WINDOW_MINUTES: '45' });
    const { getHttpEnv } = await import('../src/config/env.js');
    const env = getHttpEnv();

    expect(env.RATE_LIMIT_LOGIN_EMAIL_MAX).toBe(7);
    expect(env.RATE_LIMIT_LOGIN_EMAIL_WINDOW_MINUTES).toBe(45);
  });

  for (const value of ['0', 'abc']) {
    it(`rejects RATE_LIMIT_LOGIN_EMAIL_MAX="${value}"`, async () => {
      setEnv({ RATE_LIMIT_LOGIN_EMAIL_MAX: value });
      const { getHttpEnv } = await import('../src/config/env.js');

      expect(thrownMessage(() => getHttpEnv())).toContain('RATE_LIMIT_LOGIN_EMAIL_MAX');
    });
  }
});

describe('RATE_LIMIT_CATALOG_IP_MAX validation', () => {
  it('defaults to 1200 when unset', async () => {
    const { getHttpEnv } = await import('../src/config/env.js');

    expect(getHttpEnv().RATE_LIMIT_CATALOG_IP_MAX).toBe(1200);
  });

  it('respects a valid value', async () => {
    setEnv({ RATE_LIMIT_CATALOG_IP_MAX: '25' });
    const { getHttpEnv } = await import('../src/config/env.js');

    expect(getHttpEnv().RATE_LIMIT_CATALOG_IP_MAX).toBe(25);
  });

  for (const value of ['0', 'abc']) {
    it(`rejects RATE_LIMIT_CATALOG_IP_MAX="${value}"`, async () => {
      setEnv({ RATE_LIMIT_CATALOG_IP_MAX: value });
      const { getHttpEnv } = await import('../src/config/env.js');

      expect(thrownMessage(() => getHttpEnv())).toContain('RATE_LIMIT_CATALOG_IP_MAX');
    });
  }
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

describe('Mercado Pago and checkout configuration', () => {
  const PAYMENT_VARS = [
    'MP_ACCESS_TOKEN',
    'MP_WEBHOOK_SECRET',
    'MP_NOTIFICATION_URL',
    'FRONTEND_URL',
    'RATE_LIMIT_CHECKOUT_MAX',
    'RATE_LIMIT_CHECKOUT_WINDOW_MINUTES',
    'RATE_LIMIT_PAYMENT_REFRESH_MAX',
    'RATE_LIMIT_PAYMENT_REFRESH_WINDOW_MINUTES',
    'RATE_LIMIT_WEBHOOK_IP_MAX',
    'RATE_LIMIT_WEBHOOK_IP_WINDOW_MINUTES',
  ] as const;
  const TOKEN = 'APP_USR-1234567890-abcdefghij';
  const SECRET = 'whsec_supersecret99';
  const URL_OK = 'https://api.example.com/payments/webhook';

  beforeEach(() => {
    for (const key of PAYMENT_VARS) delete process.env[key];
  });

  afterEach(() => {
    for (const key of PAYMENT_VARS) {
      if (ORIGINAL_ENV[key] === undefined) delete process.env[key];
      else process.env[key] = ORIGINAL_ENV[key];
    }
  });

  function production(vars: Record<string, string | undefined> = {}): void {
    setEnv({
      NODE_ENV: 'production',
      CORS_ORIGIN: 'https://shop.example.com',
      TRUST_PROXY: '1',
      MP_ACCESS_TOKEN: TOKEN,
      MP_WEBHOOK_SECRET: SECRET,
      MP_NOTIFICATION_URL: URL_OK,
      ...vars,
    });
  }

  it('accepts a complete production configuration', async () => {
    production();
    const { getEnv, getPaymentEnv } = await import('../src/config/env.js');

    expect(() => getEnv()).not.toThrow();
    const env = getPaymentEnv();
    expect(env.MP_ACCESS_TOKEN).toBe(TOKEN);
    expect(env.MP_WEBHOOK_SECRET).toBe(SECRET);
    expect(env.MP_NOTIFICATION_URL).toBe(URL_OK);
    expect(env.FRONTEND_URL).toBe('https://shop.example.com');
  });

  for (const key of ['MP_ACCESS_TOKEN', 'MP_WEBHOOK_SECRET', 'MP_NOTIFICATION_URL'] as const) {
    it(`fails in production when ${key} is missing`, async () => {
      production({ [key]: undefined });
      const { getEnv, getPaymentEnv } = await import('../src/config/env.js');

      const message = thrownMessage(() => getPaymentEnv());
      expect(message).toContain(key);
      expect(message).toMatch(/required in production/);
      expect(() => getEnv()).toThrow(new RegExp(key));
    });

    it(`fails in production when ${key} is blank`, async () => {
      production({ [key]: '   ' });
      const { getPaymentEnv } = await import('../src/config/env.js');

      expect(thrownMessage(() => getPaymentEnv())).toContain(key);
    });
  }

  it('rejects an http MP_NOTIFICATION_URL in production', async () => {
    production({ MP_NOTIFICATION_URL: 'http://api.example.com/payments/webhook' });
    const { getPaymentEnv } = await import('../src/config/env.js');

    expect(thrownMessage(() => getPaymentEnv())).toContain('MP_NOTIFICATION_URL');
  });

  it('rejects a MP_NOTIFICATION_URL that is not a URL or has credentials', async () => {
    for (const value of ['api.example.com/payments/webhook', 'https://user:pass@api.example.com/payments/webhook']) {
      vi.resetModules();
      production({ MP_NOTIFICATION_URL: value });
      const { getPaymentEnv } = await import('../src/config/env.js');

      const message = thrownMessage(() => getPaymentEnv());
      expect(message).toContain('MP_NOTIFICATION_URL');
      expect(message).not.toContain('pass@');
    }
  });

  it('rejects an http FRONTEND_URL in production', async () => {
    production({ FRONTEND_URL: 'http://shop.example.com' });
    const { getPaymentEnv } = await import('../src/config/env.js');

    expect(thrownMessage(() => getPaymentEnv())).toContain('FRONTEND_URL');
  });

  it('never includes the secret values in the error message', async () => {
    production({ MP_NOTIFICATION_URL: undefined });
    const { getPaymentEnv } = await import('../src/config/env.js');

    const message = thrownMessage(() => getPaymentEnv());
    expect(message).not.toContain(TOKEN);
    expect(message).not.toContain(SECRET);
  });

  it('does not require the MP variables when NODE_ENV is test', async () => {
    setEnv({ NODE_ENV: 'test' });
    const { getEnv, getPaymentEnv } = await import('../src/config/env.js');

    const env = getPaymentEnv();
    expect(env.MP_ACCESS_TOKEN).toBeUndefined();
    expect(env.MP_WEBHOOK_SECRET).toBeUndefined();
    expect(env.MP_NOTIFICATION_URL).toBeUndefined();
    expect(() => getEnv()).not.toThrow();
  });

  it('accepts an http MP_NOTIFICATION_URL outside production', async () => {
    setEnv({ NODE_ENV: 'development', MP_NOTIFICATION_URL: 'http://localhost:3000/payments/webhook' });
    const { getPaymentEnv } = await import('../src/config/env.js');

    expect(getPaymentEnv().MP_NOTIFICATION_URL).toBe('http://localhost:3000/payments/webhook');
  });

  it('uses the checkout, refresh-payment and webhook rate limit defaults', async () => {
    const { getHttpEnv } = await import('../src/config/env.js');
    const env = getHttpEnv();

    expect(env.RATE_LIMIT_CHECKOUT_MAX).toBe(10);
    expect(env.RATE_LIMIT_CHECKOUT_WINDOW_MINUTES).toBe(10);
    expect(env.RATE_LIMIT_PAYMENT_REFRESH_MAX).toBe(20);
    expect(env.RATE_LIMIT_PAYMENT_REFRESH_WINDOW_MINUTES).toBe(10);
    expect(env.RATE_LIMIT_WEBHOOK_IP_MAX).toBe(100);
    expect(env.RATE_LIMIT_WEBHOOK_IP_WINDOW_MINUTES).toBe(15);
  });

  it('respects valid values for the new rate limits', async () => {
    setEnv({
      RATE_LIMIT_CHECKOUT_MAX: '3',
      RATE_LIMIT_CHECKOUT_WINDOW_MINUTES: '5',
      RATE_LIMIT_PAYMENT_REFRESH_MAX: '4',
      RATE_LIMIT_PAYMENT_REFRESH_WINDOW_MINUTES: '6',
      RATE_LIMIT_WEBHOOK_IP_MAX: '7',
      RATE_LIMIT_WEBHOOK_IP_WINDOW_MINUTES: '8',
    });
    const { getHttpEnv } = await import('../src/config/env.js');
    const env = getHttpEnv();

    expect([env.RATE_LIMIT_CHECKOUT_MAX, env.RATE_LIMIT_CHECKOUT_WINDOW_MINUTES]).toEqual([3, 5]);
    expect([env.RATE_LIMIT_PAYMENT_REFRESH_MAX, env.RATE_LIMIT_PAYMENT_REFRESH_WINDOW_MINUTES]).toEqual([4, 6]);
    expect([env.RATE_LIMIT_WEBHOOK_IP_MAX, env.RATE_LIMIT_WEBHOOK_IP_WINDOW_MINUTES]).toEqual([7, 8]);
  });

  for (const key of ['RATE_LIMIT_CHECKOUT_MAX', 'RATE_LIMIT_PAYMENT_REFRESH_MAX', 'RATE_LIMIT_WEBHOOK_IP_MAX']) {
    for (const value of ['0', 'abc']) {
      it(`rejects ${key}="${value}"`, async () => {
        setEnv({ [key]: value });
        const { getHttpEnv } = await import('../src/config/env.js');

        expect(thrownMessage(() => getHttpEnv())).toContain(key);
      });
    }
  }
});
