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

const originalEnv = { CORS_ORIGIN: process.env.CORS_ORIGIN, NODE_ENV: process.env.NODE_ENV };

beforeAll(() => {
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
  return sidCookie(res).split(';')[0].slice('sid='.length);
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
