import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import {
  createMemorySessionRepository,
  createMemoryUserRepository,
  createMemoryRepositories,
  type MemoryStore,
} from '../src/repositories/memory';
import type { Repositories } from '../src/repositories/types';

const ALLOWED_ORIGIN = 'http://localhost:5173';
const EVIL_ORIGIN = 'https://evil.example';
const EMAIL = 'ana@example.com';
const PASSWORD = 'Sup3rSecret!pw';
const RATE_LIMIT_MESSAGE = 'Demasiados intentos, esperá unos minutos y volvé a intentar';

// Variables that change app behavior; cleared so the tests do not depend on the developer's environment.
const ENV_KEYS = [
  'CORS_ORIGIN',
  'NODE_ENV',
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

const originalEnv: Record<string, string | undefined> = {};
for (const key of ENV_KEYS) originalEnv[key] = process.env[key];

beforeAll(() => {
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.CORS_ORIGIN = ALLOWED_ORIGIN;
  process.env.NODE_ENV = 'test';
});

afterAll(() => {
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function setup(max = 1000): { app: ReturnType<typeof createApp>; repos: Repositories } {
  const repos = createMemoryRepositories();
  return { app: createApp({ repositories: repos, authRateLimitMax: max }), repos };
}

type RateLimits = NonNullable<Parameters<typeof createApp>[0]>['rateLimits'];

/** App with explicit rate limits and no legacy alias, so unspecified limits keep their defaults. */
function setupWithLimits(rateLimits?: RateLimits): { app: ReturnType<typeof createApp>; repos: Repositories } {
  const repos = createMemoryRepositories();
  return { app: createApp({ repositories: repos, rateLimits }), repos };
}

function setCookies(res: request.Response): string[] {
  const raw = res.headers['set-cookie'] as unknown;
  if (Array.isArray(raw)) return raw as string[];
  return typeof raw === 'string' ? [raw] : [];
}

function sidCookie(res: request.Response): string {
  const cookie = setCookies(res).find((c: string) => c.startsWith('sid='));
  if (!cookie) throw new Error('No sid cookie in response');
  return cookie;
}

function sidValue(res: request.Response): string {
  return (sidCookie(res).split(';')[0] ?? '').slice('sid='.length);
}

describe('auth: full mentor walkthrough', () => {
  it('registers, reads me, logs out, is rejected, logs in again and reads me with the same email', async () => {
    const { app } = setup();
    const agent = request.agent(app);

    const reg = await agent.post('/auth/register').send({ email: EMAIL, password: PASSWORD });
    expect(reg.status).toBe(201);
    expect(reg.body.user.email).toBe(EMAIL);

    const me1 = await agent.get('/auth/me');
    expect(me1.status).toBe(200);
    expect(me1.body.user.email).toBe(EMAIL);

    const out = await agent.post('/auth/logout');
    expect(out.status).toBe(204);

    const me2 = await agent.get('/auth/me');
    expect(me2.status).toBe(401);
    expect(me2.body).toEqual({ error: 'No autenticado' });

    const login = await agent.post('/auth/login').send({ email: EMAIL, password: PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.user.email).toBe(EMAIL);
    expect(login.body.user.id).toBe(reg.body.user.id);

    const me3 = await agent.get('/auth/me');
    expect(me3.status).toBe(200);
    expect(me3.body.user.email).toBe(EMAIL);
  });
});

describe('auth: session tokens', () => {
  it('issues a different token on login and the old cookie stops working after logout', async () => {
    const { app } = setup();
    const reg = await request(app).post('/auth/register').send({ email: EMAIL, password: PASSWORD });
    const oldToken = sidValue(reg);

    const before = await request(app).get('/auth/me').set('Cookie', `sid=${oldToken}`);
    expect(before.status).toBe(200);

    const out = await request(app).post('/auth/logout').set('Cookie', `sid=${oldToken}`);
    expect(out.status).toBe(204);

    const after = await request(app).get('/auth/me').set('Cookie', `sid=${oldToken}`);
    expect(after.status).toBe(401);

    const login = await request(app).post('/auth/login').send({ email: EMAIL, password: PASSWORD });
    const newToken = sidValue(login);
    expect(newToken).not.toBe(oldToken);

    const replay = await request(app).get('/auth/me').set('Cookie', `sid=${oldToken}`);
    expect(replay.status).toBe(401);
  });

  it('sets HttpOnly, SameSite=Lax, Path=/, Max-Age=604800 and no Secure outside production', async () => {
    const { app } = setup();
    const reg = await request(app).post('/auth/register').send({ email: EMAIL, password: PASSWORD });
    const login = await request(app).post('/auth/login').send({ email: EMAIL, password: PASSWORD });

    for (const res of [reg, login]) {
      const cookie = sidCookie(res);
      expect(cookie).toMatch(/;\s*HttpOnly/i);
      expect(cookie).toMatch(/;\s*SameSite=Lax/i);
      expect(cookie).toMatch(/;\s*Path=\//i);
      expect(cookie).toMatch(/;\s*Max-Age=604800/i);
      expect(cookie).not.toMatch(/;\s*Secure/i);
    }
  });

  it('clears the sid cookie on logout', async () => {
    const { app } = setup();
    const reg = await request(app).post('/auth/register').send({ email: EMAIL, password: PASSWORD });
    const out = await request(app).post('/auth/logout').set('Cookie', `sid=${sidValue(reg)}`);

    const cookie = sidCookie(out);
    expect(cookie).toMatch(/^sid=;/);
    expect(cookie).toMatch(/Expires=Thu, 01 Jan 1970/i);
  });
});

describe('auth: no sensitive data leaks', () => {
  it('never returns passwordHash, tokenHash, a bcrypt hash or the password in any response', async () => {
    const { app } = setup();
    const agent = request.agent(app);
    const responses = [
      await agent.post('/auth/register').send({ email: EMAIL, password: PASSWORD }),
      await agent.get('/auth/me'),
      await agent.post('/auth/login').send({ email: EMAIL, password: PASSWORD }),
      await agent.post('/auth/login').send({ email: EMAIL, password: 'wrong-password-1' }),
      await agent.post('/auth/register').send({ email: EMAIL, password: PASSWORD }),
      await agent.post('/auth/logout'),
    ];

    for (const res of responses) {
      expect(res.text).not.toMatch(/passwordHash/i);
      expect(res.text).not.toMatch(/tokenHash/i);
      expect(res.text).not.toContain('$2');
      expect(res.text).not.toContain(PASSWORD);
      expect(JSON.stringify(res.headers)).not.toContain(PASSWORD);
    }
  });

  it('stores the password hashed and the email normalized in the repository', async () => {
    const { app, repos } = setup();
    await request(app).post('/auth/register').send({ email: '  Ana@Example.COM ', password: PASSWORD });

    const user = await repos.users.findByEmail(EMAIL);
    expect(user).not.toBeNull();
    expect(user?.email).toBe(EMAIL);
    expect(user?.passwordHash).not.toBe(PASSWORD);
    expect(user?.passwordHash).not.toContain(PASSWORD);
    expect(user?.passwordHash).toMatch(/^\$2[aby]\$/);
  });

  it('stores only a hash of the session token, never the raw token', async () => {
    const store: MemoryStore = { users: new Map(), sessions: new Map() };
    const repos: Repositories = {
      users: createMemoryUserRepository(store),
      sessions: createMemorySessionRepository(store),
    };
    const app = createApp({ repositories: repos, authRateLimitMax: 1000 });
    const reg = await request(app).post('/auth/register').send({ email: EMAIL, password: PASSWORD });
    const token = sidValue(reg);

    expect(store.sessions.size).toBe(1);
    for (const s of store.sessions.values()) {
      expect(s.tokenHash).not.toBe(token);
      expect(s.tokenHash).not.toContain(token);
    }
  });
});

describe('auth: registration', () => {
  it('ignores role ADMIN and isAdmin in the body and creates a CUSTOMER', async () => {
    const { app } = setup();
    const a = await request(app)
      .post('/auth/register')
      .send({ email: 'a@example.com', password: PASSWORD, role: 'ADMIN' });
    const b = await request(app)
      .post('/auth/register')
      .send({ email: 'b@example.com', password: PASSWORD, isAdmin: true });

    expect(a.status).toBe(201);
    expect(a.body.user.role).toBe('CUSTOMER');
    expect(b.status).toBe(201);
    expect(b.body.user.role).toBe('CUSTOMER');

    const me = await request(app).get('/auth/me').set('Cookie', `sid=${sidValue(a)}`);
    expect(me.body.user.role).toBe('CUSTOMER');
  });

  it('rejects a duplicate email with 409, also with different case and surrounding spaces', async () => {
    const { app } = setup();
    const first = await request(app).post('/auth/register').send({ email: EMAIL, password: PASSWORD });
    expect(first.status).toBe(201);

    for (const email of [EMAIL, '  Ana@Example.com ', 'ANA@EXAMPLE.COM']) {
      const res = await request(app).post('/auth/register').send({ email, password: PASSWORD });
      expect(res.status).toBe(409);
      expect(res.body).toEqual({ error: 'Ya existe una cuenta con ese email' });
      expect(setCookies(res)).toEqual([]);
    }
  });

  it('lets a user log in with the email in a different case and spacing', async () => {
    const { app } = setup();
    await request(app).post('/auth/register').send({ email: EMAIL, password: PASSWORD });

    const res = await request(app).post('/auth/login').send({ email: '  ANA@Example.com ', password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(EMAIL);
  });

  describe('validation (400)', () => {
    const cases: Array<{ name: string; body: unknown; error: string }> = [
      { name: 'missing email', body: { password: PASSWORD }, error: 'El email es obligatorio' },
      { name: 'empty email', body: { email: '', password: PASSWORD }, error: 'El email es obligatorio' },
      { name: 'blank email', body: { email: '   ', password: PASSWORD }, error: 'El email es obligatorio' },
      { name: 'malformed email', body: { email: 'not-an-email', password: PASSWORD }, error: 'El email no es válido' },
      { name: 'email without domain', body: { email: 'ana@', password: PASSWORD }, error: 'El email no es válido' },
      { name: 'missing password', body: { email: EMAIL }, error: 'La contraseña es obligatoria' },
      { name: 'password as number', body: { email: EMAIL, password: 12345678 }, error: 'La contraseña es obligatoria' },
      {
        name: 'short password',
        body: { email: EMAIL, password: 'short' },
        error: 'La contraseña debe tener al menos 8 caracteres',
      },
      {
        name: 'password of 73 bytes',
        body: { email: EMAIL, password: 'a'.repeat(73) },
        error: 'La contraseña es demasiado larga (máximo 72 bytes)',
      },
      {
        name: 'multibyte password of 73 bytes',
        body: { email: EMAIL, password: `${'ñ'.repeat(36)}a` },
        error: 'La contraseña es demasiado larga (máximo 72 bytes)',
      },
      { name: 'array body', body: [], error: 'El cuerpo debe ser un JSON con email y contraseña' },
      {
        name: 'email as NoSQL-style object',
        body: { email: { $ne: null }, password: PASSWORD },
        error: 'El email es obligatorio',
      },
    ];

    for (const c of cases) {
      it(`returns 400 for ${c.name}`, async () => {
        const { app } = setup();
        const res = await request(app).post('/auth/register').set('Content-Type', 'application/json').send(JSON.stringify(c.body));

        expect(res.status).toBe(400);
        expect(res.body).toEqual({ error: c.error });
        expect(setCookies(res)).toEqual([]);
      });
    }

    it('returns 400 when the body is absent', async () => {
      const { app } = setup();
      const res = await request(app).post('/auth/register');

      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'El cuerpo debe ser un JSON con email y contraseña' });
    });

    it('returns 400 with a JSON error for a bare null body (rejected by the strict JSON parser)', async () => {
      const { app } = setup();
      const res = await request(app).post('/auth/register').set('Content-Type', 'application/json').send('null');

      expect(res.status).toBe(400);
      expect(typeof res.body.error).toBe('string');
      expect(setCookies(res)).toEqual([]);
    });

    it('returns 400 when the body is not valid JSON', async () => {
      const { app } = setup();
      const res = await request(app)
        .post('/auth/register')
        .set('Content-Type', 'application/json')
        .send('{"email": ');

      expect(res.status).toBe(400);
      expect(typeof res.body.error).toBe('string');
    });

    it('accepts a password of exactly 72 bytes made of multibyte characters', async () => {
      const { app } = setup();
      const password = 'ñ'.repeat(36);
      expect(Buffer.byteLength(password, 'utf8')).toBe(72);

      const reg = await request(app).post('/auth/register').send({ email: EMAIL, password });
      expect(reg.status).toBe(201);

      const login = await request(app).post('/auth/login').send({ email: EMAIL, password });
      expect(login.status).toBe(200);
    });
  });
});

describe('auth: login', () => {
  it('returns the same status and body for a wrong password and for an unknown email', async () => {
    const { app } = setup();
    await request(app).post('/auth/register').send({ email: EMAIL, password: PASSWORD });

    const wrongPassword = await request(app).post('/auth/login').send({ email: EMAIL, password: 'wrong-password-1' });
    const unknownEmail = await request(app)
      .post('/auth/login')
      .send({ email: 'nobody@example.com', password: 'wrong-password-1' });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body).toEqual({ error: 'Email o contraseña incorrectos' });
    expect(unknownEmail.body).toEqual(wrongPassword.body);
    expect(setCookies(wrongPassword)).toEqual([]);
    expect(setCookies(unknownEmail)).toEqual([]);
  });

  it('rejects a login with a password longer than 72 bytes that shares the first 72 bytes', async () => {
    const { app } = setup();
    const password = 'a'.repeat(72);
    await request(app).post('/auth/register').send({ email: EMAIL, password });

    const res = await request(app).post('/auth/login').send({ email: EMAIL, password: `${password}extra` });
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'Email o contraseña incorrectos' });
  });

  it('rejects an email object (injection attempt) with 400 and sets no cookie', async () => {
    const { app } = setup();
    await request(app).post('/auth/register').send({ email: EMAIL, password: PASSWORD });

    const res = await request(app).post('/auth/login').send({ email: { $ne: null }, password: { $ne: null } });
    expect(res.status).toBe(400);
    expect(setCookies(res)).toEqual([]);
  });
});

describe('auth: sessions and logout', () => {
  it('returns 401 on /auth/me without a cookie', async () => {
    const { app } = setup();
    const res = await request(app).get('/auth/me');

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'No autenticado' });
  });

  it('returns 401 for unknown or malformed sid tokens', async () => {
    const { app } = setup();
    const tokens = [
      'a'.repeat(43), // well-formed but unknown
      'garbage',
      '',
      'a'.repeat(500),
      '../../etc/passwd',
      "' OR 1=1 --",
      'undefined',
    ];

    for (const token of tokens) {
      const res = await request(app).get('/auth/me').set('Cookie', `sid=${encodeURIComponent(token)}`);
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: 'No autenticado' });
    }
  });

  it('returns 401 for an expired session using the in-memory store', async () => {
    const store: MemoryStore = { users: new Map(), sessions: new Map() };
    const repos: Repositories = {
      users: createMemoryUserRepository(store),
      sessions: createMemorySessionRepository(store),
    };
    const app = createApp({ repositories: repos, authRateLimitMax: 1000 });
    const reg = await request(app).post('/auth/register').send({ email: EMAIL, password: PASSWORD });
    const cookie = `sid=${sidValue(reg)}`;

    expect((await request(app).get('/auth/me').set('Cookie', cookie)).status).toBe(200);

    for (const session of store.sessions.values()) {
      session.expiresAt = new Date(Date.now() - 1000);
    }

    const res = await request(app).get('/auth/me').set('Cookie', cookie);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'No autenticado' });
  });

  it('returns 204 on logout without a session and when logging out twice', async () => {
    const { app } = setup();
    const noSession = await request(app).post('/auth/logout');
    expect(noSession.status).toBe(204);

    const agent = request.agent(app);
    await agent.post('/auth/register').send({ email: EMAIL, password: PASSWORD });
    expect((await agent.post('/auth/logout')).status).toBe(204);
    expect((await agent.post('/auth/logout')).status).toBe(204);
  });

  it('returns 204 on logout with a garbage cookie', async () => {
    const { app } = setup();
    const res = await request(app).post('/auth/logout').set('Cookie', 'sid=garbage');
    expect(res.status).toBe(204);
  });

  it('invalidates the sessions of a deleted user', async () => {
    const { app, repos } = setup();
    const agent = request.agent(app);
    const reg = await agent.post('/auth/register').send({ email: EMAIL, password: PASSWORD });
    expect((await agent.get('/auth/me')).status).toBe(200);

    await repos.users.deleteById(reg.body.user.id);

    const res = await agent.get('/auth/me');
    expect(res.status).toBe(401);
  });

  it('keeps other sessions of the same user alive when one session logs out', async () => {
    const { app } = setup();
    const reg = await request(app).post('/auth/register').send({ email: EMAIL, password: PASSWORD });
    const login = await request(app).post('/auth/login').send({ email: EMAIL, password: PASSWORD });
    const t1 = sidValue(reg);
    const t2 = sidValue(login);

    await request(app).post('/auth/logout').set('Cookie', `sid=${t1}`);

    expect((await request(app).get('/auth/me').set('Cookie', `sid=${t1}`)).status).toBe(401);
    expect((await request(app).get('/auth/me').set('Cookie', `sid=${t2}`)).status).toBe(200);
  });
});

describe('auth: CSRF origin check', () => {
  it('rejects POST /auth/login from a disallowed origin with 403 and no cookie', async () => {
    const { app } = setup();
    await request(app).post('/auth/register').send({ email: EMAIL, password: PASSWORD });

    const res = await request(app)
      .post('/auth/login')
      .set('Origin', EVIL_ORIGIN)
      .send({ email: EMAIL, password: PASSWORD });

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'Acceso denegado' });
    expect(setCookies(res)).toEqual([]);
  });

  it('rejects register and logout from a disallowed origin with 403', async () => {
    const { app } = setup();
    const reg = await request(app)
      .post('/auth/register')
      .set('Origin', EVIL_ORIGIN)
      .send({ email: EMAIL, password: PASSWORD });
    const out = await request(app).post('/auth/logout').set('Origin', EVIL_ORIGIN);

    expect(reg.status).toBe(403);
    expect(out.status).toBe(403);
  });

  it('does not log out a victim when the logout request comes from a disallowed origin', async () => {
    const { app } = setup();
    const agent = request.agent(app);
    await agent.post('/auth/register').send({ email: EMAIL, password: PASSWORD });

    await agent.post('/auth/logout').set('Origin', EVIL_ORIGIN);

    expect((await agent.get('/auth/me')).status).toBe(200);
  });

  it('allows POST /auth/login from the allowed origin', async () => {
    const { app } = setup();
    await request(app).post('/auth/register').send({ email: EMAIL, password: PASSWORD });

    const res = await request(app)
      .post('/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email: EMAIL, password: PASSWORD });

    expect(res.status).toBe(200);
    expect(sidCookie(res)).toMatch(/^sid=/);
  });

  it('does not block a GET /auth/me that carries a foreign origin (read-only)', async () => {
    const { app } = setup();
    const res = await request(app).get('/auth/me').set('Origin', EVIL_ORIGIN);
    expect(res.status).toBe(401);
  });
});

describe('auth: rate limiting', () => {
  it('blocks the third register attempt with 429 when the limit is 2', async () => {
    const { app } = setup(2);

    const r1 = await request(app).post('/auth/register').send({ email: 'a@example.com', password: PASSWORD });
    const r2 = await request(app).post('/auth/register').send({ email: 'b@example.com', password: PASSWORD });
    const r3 = await request(app).post('/auth/register').send({ email: 'c@example.com', password: PASSWORD });

    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r3.status).toBe(429);
    expect(r3.body).toEqual({ error: RATE_LIMIT_MESSAGE });
  });

  it('blocks the login after 2 failed attempts with 429', async () => {
    const { app } = setup(2);
    await request(app).post('/auth/register').send({ email: EMAIL, password: PASSWORD });
    const bad = { email: EMAIL, password: 'wrong-password-1' };

    expect((await request(app).post('/auth/login').send(bad)).status).toBe(401);
    expect((await request(app).post('/auth/login').send(bad)).status).toBe(401);

    const blocked = await request(app).post('/auth/login').send(bad);
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: RATE_LIMIT_MESSAGE });
  });

  it('also blocks a correct password once the failed-attempt limit has been exceeded', async () => {
    const { app } = setup(2);
    await request(app).post('/auth/register').send({ email: EMAIL, password: PASSWORD });
    const bad = { email: EMAIL, password: 'wrong-password-1' };
    await request(app).post('/auth/login').send(bad);
    await request(app).post('/auth/login').send(bad);
    await request(app).post('/auth/login').send(bad);

    const res = await request(app).post('/auth/login').send({ email: EMAIL, password: PASSWORD });
    expect(res.status).toBe(429);
  });

  it('does not block repeated successful logins', async () => {
    const { app } = setup(2);
    await request(app).post('/auth/register').send({ email: EMAIL, password: PASSWORD });

    for (let i = 0; i < 6; i += 1) {
      const res = await request(app).post('/auth/login').send({ email: EMAIL, password: PASSWORD });
      expect(res.status).toBe(200);
    }
  });
});

describe('auth: rate limit tiers', () => {
  const MENTOR = 'mentor@example.com';
  const bad = (email: string): { email: string; password: string } => ({ email, password: 'wrong-password-1' });

  it('lets the mentor walk through register, login, logout, login and me after 20 failed logins with other emails (default limits)', async () => {
    const { app } = setupWithLimits();

    for (let i = 0; i < 20; i += 1) {
      const res = await request(app).post('/auth/login').send(bad(`attacker${i}@example.com`));
      expect(res.status).toBe(401);
    }

    const agent = request.agent(app);
    const reg = await agent.post('/auth/register').send({ email: MENTOR, password: PASSWORD });
    expect(reg.status).toBe(201);
    const login1 = await agent.post('/auth/login').send({ email: MENTOR, password: PASSWORD });
    expect(login1.status).toBe(200);
    const out = await agent.post('/auth/logout');
    expect(out.status).toBe(204);
    const login2 = await agent.post('/auth/login').send({ email: MENTOR, password: PASSWORD });
    expect(login2.status).toBe(200);
    const me = await agent.get('/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(MENTOR);
  });

  it('blocks a login after 3 failed attempts per account, even with the right password or a different email spelling, without affecting other users', async () => {
    const { app } = setupWithLimits({ loginPerAccount: 3 });
    await request(app).post('/auth/register').send({ email: MENTOR, password: PASSWORD });
    await request(app).post('/auth/register').send({ email: 'other@example.com', password: PASSWORD });

    for (let i = 0; i < 3; i += 1) {
      expect((await request(app).post('/auth/login').send(bad(MENTOR))).status).toBe(401);
    }

    const correct = await request(app).post('/auth/login').send({ email: MENTOR, password: PASSWORD });
    expect(correct.status).toBe(429);
    expect(correct.body).toEqual({ error: RATE_LIMIT_MESSAGE });

    const variant = await request(app).post('/auth/login').send({ email: '  MENTOR@Example.COM ', password: PASSWORD });
    expect(variant.status).toBe(429);
    expect(variant.body).toEqual({ error: RATE_LIMIT_MESSAGE });

    const other = await request(app).post('/auth/login').send({ email: 'other@example.com', password: PASSWORD });
    expect(other.status).toBe(200);
  });

  it('blocks the 4th login from the same IP with 429 when loginPerIp is 3, even if all were successful', async () => {
    const { app } = setupWithLimits({ loginPerIp: 3 });
    await request(app).post('/auth/register').send({ email: MENTOR, password: PASSWORD });

    for (let i = 0; i < 3; i += 1) {
      expect((await request(app).post('/auth/login').send({ email: MENTOR, password: PASSWORD })).status).toBe(200);
    }

    const blocked = await request(app).post('/auth/login').send({ email: MENTOR, password: PASSWORD });
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: RATE_LIMIT_MESSAGE });
  });

  it('blocks the 3rd register from the same IP with 429 when registerPerIp is 2', async () => {
    const { app } = setupWithLimits({ registerPerIp: 2 });

    const r1 = await request(app).post('/auth/register').send({ email: 'a@example.com', password: PASSWORD });
    const r2 = await request(app).post('/auth/register').send({ email: 'b@example.com', password: PASSWORD });
    const r3 = await request(app).post('/auth/register').send({ email: 'c@example.com', password: PASSWORD });

    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r3.status).toBe(429);
    expect(r3.body).toEqual({ error: RATE_LIMIT_MESSAGE });
  });

  /** Builds an app with TRUST_PROXY=2 (frontend rewrite + platform proxy) and restores the variable afterwards. */
  function withTrustProxy<T>(fn: () => T): T {
    const previous = process.env.TRUST_PROXY;
    process.env.TRUST_PROXY = '2';
    try {
      return fn();
    } finally {
      if (previous === undefined) delete process.env.TRUST_PROXY;
      else process.env.TRUST_PROXY = previous;
    }
  }

  /** X-Forwarded-For with a distinct client IP per n (trust proxy 2 takes the first entry as the client). */
  const fakeIp = (n: number): string => `10.0.0.${n}, 203.0.113.${n}`;

  it('lets the mentor in after a scanner sends 60 invalid/duplicate registers and 150 failed logins from the same IP (default limits)', async () => {
    const { app } = setupWithLimits();
    const seed = await request(app).post('/auth/register').send({ email: 'dup@example.com', password: PASSWORD });
    expect(seed.status).toBe(201);

    for (let i = 0; i < 60; i += 1) {
      const body = i % 2 === 0 ? { email: 'dup@example.com', password: PASSWORD } : { email: `bad${i}`, password: PASSWORD };
      const res = await request(app).post('/auth/register').send(body);
      expect(res.status).toBe(i % 2 === 0 ? 409 : 400);
    }
    for (let i = 0; i < 150; i += 1) {
      const res = await request(app).post('/auth/login').send(bad(`random${i}@example.com`));
      expect(res.status).toBe(401);
    }

    const agent = request.agent(app);
    expect((await agent.post('/auth/register').send({ email: MENTOR, password: PASSWORD })).status).toBe(201);
    expect((await agent.get('/auth/me')).status).toBe(200);
    expect((await agent.post('/auth/logout')).status).toBe(204);
    expect((await agent.post('/auth/login').send({ email: MENTOR, password: PASSWORD })).status).toBe(200);
    expect((await agent.get('/auth/me')).status).toBe(200);
  }, 60_000);

  it('does not count failed registers against registerPerIp: 10 invalid, then 2 valid pass and the 3rd valid gets 429', async () => {
    const { app } = setupWithLimits({ registerPerIp: 2 });

    for (let i = 0; i < 10; i += 1) {
      const res = await request(app).post('/auth/register').send({ email: `invalid${i}`, password: PASSWORD });
      expect(res.status).toBe(400);
    }

    const r1 = await request(app).post('/auth/register').send({ email: 'a@example.com', password: PASSWORD });
    const r2 = await request(app).post('/auth/register').send({ email: 'b@example.com', password: PASSWORD });
    const r3 = await request(app).post('/auth/register').send({ email: 'c@example.com', password: PASSWORD });
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r3.status).toBe(429);
    expect(r3.body).toEqual({ error: RATE_LIMIT_MESSAGE });
  });

  it('does not count failed logins against loginPerIp: 10 failed, then 2 correct pass and the 3rd correct gets 429', async () => {
    const { app } = setupWithLimits({ loginPerIp: 2 });
    await request(app).post('/auth/register').send({ email: MENTOR, password: PASSWORD });

    for (let i = 0; i < 10; i += 1) {
      expect((await request(app).post('/auth/login').send(bad(`nobody${i}@example.com`))).status).toBe(401);
    }

    const ok = { email: MENTOR, password: PASSWORD };
    expect((await request(app).post('/auth/login').send(ok)).status).toBe(200);
    expect((await request(app).post('/auth/login').send(ok)).status).toBe(200);
    const third = await request(app).post('/auth/login').send(ok);
    expect(third.status).toBe(429);
    expect(third.body).toEqual({ error: RATE_LIMIT_MESSAGE });
  });

  it('stops brute force against one email from rotating IPs with loginPerEmail, even with the right password', async () => {
    const app = withTrustProxy(() => setupWithLimits({ loginPerEmail: 3 }).app);
    await request(app).post('/auth/register').set('X-Forwarded-For', fakeIp(1)).send({ email: MENTOR, password: PASSWORD });

    for (let i = 10; i < 13; i += 1) {
      const res = await request(app).post('/auth/login').set('X-Forwarded-For', fakeIp(i)).send(bad(MENTOR));
      expect(res.status).toBe(401);
    }

    const blocked = await request(app)
      .post('/auth/login')
      .set('X-Forwarded-For', fakeIp(99))
      .send({ email: MENTOR, password: PASSWORD });
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: RATE_LIMIT_MESSAGE });
  });

  it('does not let one insistent IP lock the account for everyone: the mentor logs in from another IP', async () => {
    const app = withTrustProxy(() => setupWithLimits({ loginPerAccount: 3, loginPerEmail: 5 }).app);
    await request(app).post('/auth/register').set('X-Forwarded-For', fakeIp(1)).send({ email: MENTOR, password: PASSWORD });

    for (let i = 0; i < 20; i += 1) {
      const res = await request(app).post('/auth/login').set('X-Forwarded-For', fakeIp(50)).send(bad(MENTOR));
      expect(res.status).toBe(i < 3 ? 401 : 429);
    }

    const mentor = await request(app)
      .post('/auth/login')
      .set('X-Forwarded-For', fakeIp(77))
      .send({ email: MENTOR, password: PASSWORD });
    expect(mentor.status).toBe(200);
  });

  it('answers 400 (not 429 from loginPerEmail) to 40 login bodies without a string email', async () => {
    const { app } = setupWithLimits({ loginPerEmail: 3, loginPerAccount: 1000 });

    for (let i = 0; i < 40; i += 1) {
      const res = await request(app).post('/auth/login').send({ email: 123, password: 'x' });
      expect(res.status).toBe(400);
    }
  });
});

describe('auth: session cap', () => {
  it('keeps at most 10 active sessions per user: the oldest of 11 logins is revoked and the newest works', async () => {
    const { app } = setupWithLimits({ loginPerIp: 1000, loginPerAccount: 1000 });
    await request(app).post('/auth/register').send({ email: EMAIL, password: PASSWORD });

    const cookies: string[] = [];
    for (let i = 0; i < 11; i += 1) {
      const res = await request(app).post('/auth/login').send({ email: EMAIL, password: PASSWORD });
      expect(res.status).toBe(200);
      cookies.push(`sid=${sidValue(res)}`);
    }

    const first = cookies[0] ?? '';
    const last = cookies[cookies.length - 1] ?? '';
    expect((await request(app).get('/auth/me').set('Cookie', first)).status).toBe(401);
    expect((await request(app).get('/auth/me').set('Cookie', last)).status).toBe(200);
  });
});

describe('auth: email normalization on login', () => {
  it('logs in with "mentor@example.com" after registering with "  Mentor@Example.COM "', async () => {
    const { app } = setupWithLimits();
    const reg = await request(app).post('/auth/register').send({ email: '  Mentor@Example.COM ', password: PASSWORD });
    expect(reg.status).toBe(201);
    expect(reg.body.user.email).toBe('mentor@example.com');

    const login = await request(app).post('/auth/login').send({ email: 'mentor@example.com', password: PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.user.id).toBe(reg.body.user.id);
  });
});

describe('auth: CSRF with Sec-Fetch-Site and Referer', () => {
  async function registered(): Promise<{ app: ReturnType<typeof createApp>; cookie: string }> {
    const { app } = setup();
    const reg = await request(app).post('/auth/register').send({ email: EMAIL, password: PASSWORD });
    return { app, cookie: `sid=${sidValue(reg)}` };
  }

  it('rejects logout with a session cookie, no Origin and Sec-Fetch-Site cross-site, and keeps the session alive', async () => {
    const { app, cookie } = await registered();

    const res = await request(app).post('/auth/logout').set('Cookie', cookie).set('Sec-Fetch-Site', 'cross-site');
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'Acceso denegado' });

    expect((await request(app).get('/auth/me').set('Cookie', cookie)).status).toBe(200);
  });

  it('rejects logout with a session cookie, no Origin, no Sec-Fetch-Site and a Referer from another site', async () => {
    const { app, cookie } = await registered();

    const res = await request(app)
      .post('/auth/logout')
      .set('Cookie', cookie)
      .set('Referer', `${EVIL_ORIGIN}/x`);
    expect(res.status).toBe(403);
    expect((await request(app).get('/auth/me').set('Cookie', cookie)).status).toBe(200);
  });

  it('allows logout with a session cookie and a Referer from the allowed origin', async () => {
    const { app, cookie } = await registered();

    const res = await request(app)
      .post('/auth/logout')
      .set('Cookie', cookie)
      .set('Referer', `${ALLOWED_ORIGIN}/page`);
    expect(res.status).toBe(204);
  });

  it('does not block by CSRF a login without cookie and Origin that carries Sec-Fetch-Site cross-site', async () => {
    const { app } = setup();
    await request(app).post('/auth/register').send({ email: EMAIL, password: PASSWORD });

    const res = await request(app)
      .post('/auth/login')
      .set('Sec-Fetch-Site', 'cross-site')
      .send({ email: EMAIL, password: PASSWORD });
    expect(res.status).toBe(200);
  });
});

describe('auth: Secure cookie flag', () => {
  it('adds Secure to the sid cookie when COOKIE_SECURE=true', async () => {
    process.env.COOKIE_SECURE = 'true';
    try {
      const { app } = setup();
      const reg = await request(app).post('/auth/register').send({ email: EMAIL, password: PASSWORD });
      expect(reg.status).toBe(201);
      expect(sidCookie(reg)).toMatch(/;\s*Secure/i);

      const login = await request(app).post('/auth/login').send({ email: EMAIL, password: PASSWORD });
      expect(sidCookie(login)).toMatch(/;\s*Secure/i);
    } finally {
      delete process.env.COOKIE_SECURE;
    }
  });
});
