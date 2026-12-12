import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { SEED_PRODUCTS } from '../src/data/seed-products';
import { createMemoryRepositories } from '../src/repositories/memory';

const PASSWORD = 'Sup3rSecret!pw';
const ORIGIN = 'http://localhost:5173';
const FOREIGN_ORIGIN = 'https://evil.example.com';

const SLUG = SEED_PRODUCTS[0]!.slug;
const OTHER_SLUG = SEED_PRODUCTS[1]!.slug;

const MSG_BODY = 'La reseña debe enviarse como un objeto JSON con el campo «body»';
const MSG_LENGTH = 'La reseña debe tener entre 3 y 1000 caracteres';
const MSG_CHARS = 'La reseña contiene caracteres no permitidos';
const MSG_ANGLE = 'La reseña no puede contener los caracteres < ni >';
const MSG_DUP = 'Ya publicaste una reseña para este producto';
const MSG_NOT_FOUND = 'Producto no encontrado';
const MSG_RATE = 'Enviaste demasiadas reseñas, esperá unos minutos y volvé a intentar';

beforeAll(() => {
  delete process.env.COOKIE_SECURE;
  delete process.env.COOKIE_SAMESITE;
  process.env.CORS_ORIGIN = ORIGIN;
  process.env.NODE_ENV = 'test';
});

type App = ReturnType<typeof createApp>;

type RateLimits = NonNullable<Parameters<typeof createApp>[0]>['rateLimits'];

function setup(rateLimits?: RateLimits) {
  const repositories = createMemoryRepositories({ products: SEED_PRODUCTS });
  const app = createApp({ repositories, authRateLimitMax: 1000, rateLimits });
  return { app, repositories };
}

async function register(app: App, email: string) {
  const agent = request.agent(app);
  const res = await agent.post('/auth/register').send({ email, password: PASSWORD });
  expect(res.status).toBe(201);
  return agent;
}

type Agent = Awaited<ReturnType<typeof register>>;

function post(agent: Agent, body: unknown, slug = SLUG) {
  return agent.post(`/products/${slug}/reviews`).send(body as object);
}

const list = (app: App, query = '', slug = SLUG) => request(app).get(`/products/${slug}/reviews${query}`);

function expectNoLeaks(body: unknown, emails: string[] = []) {
  const text = JSON.stringify(body);
  expect(text).not.toMatch(/passwordHash/i);
  expect(text).not.toMatch(/userId/);
  expect(text).not.toMatch(/email/i);
  expect(text).not.toContain('@');
  for (const e of emails) expect(text).not.toContain(e);
}

const ITEM_KEYS = ['author', 'body', 'createdAt', 'id'];

describe('reviews - consigna criterion', () => {
  it('lets a logged-in user publish and other users and guests see it with an alias only', async () => {
    const { app } = setup();
    const a = await register(app, 'fernando@example.com');
    const b = await register(app, 'beatriz@example.com');

    const created = await post(a, { body: '  Excelente adorno, llegó rápido  ' });
    expect(created.status).toBe(201);
    expect(Object.keys(created.body)).toEqual(['review']);
    expect(Object.keys(created.body.review).sort()).toEqual(ITEM_KEYS);
    expect(created.body.review.body).toBe('Excelente adorno, llegó rápido');
    expect(created.body.review.author).toBe('f***');
    expectNoLeaks(created.body, ['fernando']);

    for (const res of [await b.get(`/products/${SLUG}/reviews`), await list(app)]) {
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(1);
      expect(res.body.items).toHaveLength(1);
      expect(Object.keys(res.body.items[0]).sort()).toEqual(ITEM_KEYS);
      expect(res.body.items[0].id).toBe(created.body.review.id);
      expect(res.body.items[0].body).toBe('Excelente adorno, llegó rápido');
      expect(res.body.items[0].author).toBe('f***');
      expect(Object.keys(res.body).sort()).toEqual(['items', 'limit', 'page', 'total', 'totalPages']);
      expectNoLeaks(res.body, ['fernando', 'example.com']);
    }
  });

  it('can publish again after logout and login', async () => {
    const { app } = setup();
    const agent = await register(app, 'lola@example.com');
    expect((await agent.post('/auth/logout')).status).toBeLessThan(300);
    expect((await post(agent, { body: 'hola' })).status).toBe(401);
    const login = await agent.post('/auth/login').send({ email: 'lola@example.com', password: PASSWORD });
    expect(login.status).toBe(200);
    expect((await post(agent, { body: 'Muy lindo' })).status).toBe(201);
  });

  it('works with the product id as well as the slug', async () => {
    const { app, repositories } = setup();
    const product = await repositories.products.findActiveByIdOrSlug(SLUG);
    const a = await register(app, 'ana@example.com');
    expect((await post(a, { body: 'Por id' }, product!.id)).status).toBe(201);
    const res = await list(app, '', SLUG);
    expect(res.body.items.map((i: { body: string }) => i.body)).toEqual(['Por id']);
  });

  it('returns an empty page for a product with no reviews', async () => {
    const { app } = setup();
    const res = await list(app);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ items: [], page: 1, limit: 12, total: 0, totalPages: 0 });
  });
});

describe('reviews - authentication and CSRF', () => {
  it('rejects POST without a session with 401 and creates nothing', async () => {
    const { app } = setup();
    const res = await request(app).post(`/products/${SLUG}/reviews`).send({ body: 'Sin sesión' });
    expect(res.status).toBe(401);
    expect((await list(app)).body.total).toBe(0);
  });

  it('rejects POST with a foreign Origin with 403 and creates nothing', async () => {
    const { app } = setup();
    const a = await register(app, 'csrf@example.com');
    const res = await a.post(`/products/${SLUG}/reviews`).set('Origin', FOREIGN_ORIGIN).send({ body: 'Desde otro sitio' });
    expect(res.status).toBe(403);
    expect((await list(app)).body.total).toBe(0);
  });

  it('accepts POST with the allowed Origin', async () => {
    const { app } = setup();
    const a = await register(app, 'okorigin@example.com');
    const res = await a.post(`/products/${SLUG}/reviews`).set('Origin', ORIGIN).send({ body: 'Desde el frontend' });
    expect(res.status).toBe(201);
  });
});

describe('reviews - forged body', () => {
  it.each([
    ['userId', { body: 'Reseña falsa', userId: 'otro-usuario' }],
    ['author', { body: 'Reseña falsa', author: 'admin***' }],
    ['productId', { body: 'Reseña falsa', productId: 'x' }],
    ['createdAt', { body: 'Reseña falsa', createdAt: '2000-01-01T00:00:00.000Z' }],
  ])('rejects extra key %s with 400 and creates nothing', async (_name, payload) => {
    const { app } = setup();
    const a = await register(app, 'forja@example.com');
    const res = await post(a, payload);
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain(MSG_BODY);
    expect((await list(app)).body.total).toBe(0);
  });

  it.each([['array', []], ['string', '"hola mundo"'], ['null', null], ['number', 5]])(
    'rejects a non-object body (%s) with 400',
    async (_name, payload) => {
      const { app } = setup();
      const a = await register(app, 'noobj@example.com');
      const res = await a.post(`/products/${SLUG}/reviews`).set('Content-Type', 'application/json').send(JSON.stringify(payload));
      expect(res.status).toBe(400);
      expect((await list(app)).body.total).toBe(0);
    },
  );

  it('rejects a POST with no body at all with 400', async () => {
    const { app } = setup();
    const a = await register(app, 'vacio@example.com');
    const res = await a.post(`/products/${SLUG}/reviews`);
    expect(res.status).toBe(400);
  });
});

describe('reviews - duplicates', () => {
  it('rejects a second review of the same product with 409, allows another product and another user', async () => {
    const { app } = setup();
    const a = await register(app, 'a@example.com');
    const b = await register(app, 'b@example.com');
    expect((await post(a, { body: 'Primera' })).status).toBe(201);

    const dup = await post(a, { body: 'Segunda' });
    expect(dup.status).toBe(409);
    expect(JSON.stringify(dup.body)).toContain(MSG_DUP);

    expect((await post(a, { body: 'Otro producto' }, OTHER_SLUG)).status).toBe(201);
    expect((await post(b, { body: 'Otro usuario' })).status).toBe(201);

    const res = await list(app);
    expect(res.body.total).toBe(2);
    expect(res.body.items.map((i: { body: string }) => i.body)).toEqual(['Otro usuario', 'Primera']);
  });
});

describe('reviews - product not found', () => {
  it.each([
    ['nonexistent slug', 'no-existe-este-producto'],
    ['uppercase', 'ABC'],
    ['with dots', 'a.b'],
    ['with encoded slash', 'a%2Fb'],
    ['with spaces', 'a%20b'],
    ['too long', 'a'.repeat(101)],
    ['with sql', "x'%20OR%201=1"],
  ])('returns 404 on GET and POST for %s', async (_name, slug) => {
    const { app } = setup();
    const a = await register(app, 'nf@example.com');
    const g = await request(app).get(`/products/${slug}/reviews`);
    expect(g.status).toBe(404);
    expect(JSON.stringify(g.body)).toContain(MSG_NOT_FOUND);
    const p = await post(a, { body: 'Reseña válida' }, slug);
    expect(p.status).toBe(404);
    expect(JSON.stringify(p.body)).toContain(MSG_NOT_FOUND);
  });

  it('returns 404 on GET and POST for an inactive product and does not leak its reviews', async () => {
    const { app, repositories } = setup();
    const a = await register(app, 'inact@example.com');
    const b = await register(app, 'inact2@example.com');
    expect((await post(a, { body: 'Antes de la baja' })).status).toBe(201);
    const product = await repositories.products.findActiveByIdOrSlug(SLUG);
    await repositories.products.update(product!.id, { isActive: false });

    expect((await list(app)).status).toBe(404);
    expect((await request(app).get(`/products/${product!.id}/reviews`)).status).toBe(404);
    const p = await post(b, { body: 'Después de la baja' });
    expect(p.status).toBe(404);
    expect(JSON.stringify(p.body)).toContain(MSG_NOT_FOUND);
  });

  it('answers 401 (not 404) for a guest POST to an unknown product', async () => {
    const { app } = setup();
    const res = await request(app).post('/products/no-existe/reviews').send({ body: 'Hola' });
    expect(res.status).toBe(401);
  });
});

describe('reviews - text validation', () => {
  const emojis = (n: number) => '\u{1F384}'.repeat(n);

  async function attempt(payload: unknown) {
    const { app } = setup();
    const a = await register(app, 'texto@example.com');
    const res = await post(a, payload);
    const total = (await list(app)).body.total as number;
    return { res, total };
  }

  it.each([
    ['3 chars', 'abc'],
    ['1000 chars', 'a'.repeat(1000)],
    ['1000 emojis (code points)', emojis(1000)],
    ['3 emojis', emojis(3)],
    ['padded 3 chars', '   abc   '],
    ['newline inside', 'línea uno\nlínea dos'],
    ['accents and ñ', 'Árbol navideño ¡hermoso!'],
    ['ampersand and quotes', 'Tom & "Jerry" \'ok\''],
  ])('accepts %s', async (_name, text) => {
    const { res, total } = await attempt({ body: text });
    expect(res.status).toBe(201);
    expect(total).toBe(1);
    expect(res.body.review.body).toBe(text.trim());
  });

  it.each([
    ['2 chars', 'ab'],
    ['1001 chars', 'a'.repeat(1001)],
    ['1001 emojis', emojis(1001)],
    ['only spaces', '      '],
    ['empty', ''],
    ['padded to 2 chars', '  ab  '],
    ['1001 chars padded to look short', ` ${'a'.repeat(1001)} `],
  ])('rejects %s with the length message', async (_name, text) => {
    const { res, total } = await attempt({ body: text });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain(MSG_LENGTH);
    expect(total).toBe(0);
  });

  it.each([
    ['missing', {}],
    ['number', { body: 12345 }],
    ['null', { body: null }],
    ['boolean', { body: true }],
    ['array', { body: ['abc'] }],
    ['object', { body: { text: 'abc' } }],
  ])('rejects a %s body field with 400', async (_name, payload) => {
    const { res, total } = await attempt(payload);
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain(MSG_LENGTH);
    expect(total).toBe(0);
  });

  it.each([
    ['U+202E (bidi override)', 'hola ‮ mundo'],
    ['U+200B (zero width space)', 'hola ​ mundo'],
    ['U+FEFF at the start', '﻿hola mundo'],
    ['U+0085 (next line)', 'hola\u0085mundo'],
    ['U+2028 (line separator)', 'hola mundo'],
    ['U+2029 (paragraph separator)', 'hola mundo'],
    ['carriage return', 'hola\r\nmundo'],
    ['NUL', 'hola\u0000mundo'],
    ['tab', 'hola\tmundo'],
    ['U+200B around valid text', '​hola​'],
  ])('rejects %s with the chars message', async (_name, text) => {
    const { res, total } = await attempt({ body: text });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain(MSG_CHARS);
    expect(total).toBe(0);
  });

  it.each([
    ['script tag', '<script>alert(1)</script>'],
    ['lone <', 'a < b'],
    ['lone >', 'a > b'],
    ['img onerror', '<img src=x onerror=alert(1)>'],
  ])('rejects %s with the angle brackets message', async (_name, text) => {
    const { res, total } = await attempt({ body: text });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain(MSG_ANGLE);
    expect(total).toBe(0);
  });

  it('stores HTML-looking text without brackets as plain text', async () => {
    const { res } = await attempt({ body: 'javascript:alert(1) &lt;b&gt;' });
    expect(res.status).toBe(201);
    expect(res.body.review.body).toBe('javascript:alert(1) &lt;b&gt;');
  });
});

describe('reviews - lone surrogates and private use characters', () => {
  it.each([
    ['lone high surrogate', 'hola \uD800 mundo'],
    ['lone low surrogate', 'hola \uDC00 mundo'],
    ['inverted surrogate pair', 'hola \uDC00\uD800 mundo'],
    ['private use character', 'hola  mundo'],
  ])('rejects %s with 400 and the chars message', async (_name, text) => {
    const { app } = setup();
    const a = await register(app, 'sur@example.com');
    const res = await post(a, { body: text });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain(MSG_CHARS);
    expect((await list(app)).body.total).toBe(0);
  });

  it('rejects a lone surrogate sent as a raw JSON escape with 400, not 500', async () => {
    const { app } = setup();
    const a = await register(app, 'sur-raw@example.com');
    const raw = '{"body":"hola \\ud800 mundo"}';
    const res = await a.post(`/products/${SLUG}/reviews`).set('Content-Type', 'application/json').send(raw);
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain(MSG_CHARS);
    expect((await list(app)).body.total).toBe(0);
  });

  it('still accepts a valid emoji (surrogate pair) with 201', async () => {
    const { app } = setup();
    const a = await register(app, 'sur-emoji@example.com');
    const res = await post(a, { body: 'Hermoso \u{1F384}' });
    expect(res.status).toBe(201);
    expect(res.body.review.body).toBe('Hermoso \u{1F384}');
  });
});

describe('reviews - pagination and order', () => {
  async function seedReviews(app: App, n: number) {
    for (let i = 1; i <= n; i += 1) {
      const u = await register(app, `user${i}@example.com`);
      expect((await post(u, { body: `Reseña número ${i}` })).status).toBe(201);
    }
  }

  it('lists newest first with total, totalPages and a second page', async () => {
    const { app } = setup();
    await seedReviews(app, 5);

    const p1 = await list(app, '?limit=2');
    expect(p1.status).toBe(200);
    expect(p1.body).toMatchObject({ page: 1, limit: 2, total: 5, totalPages: 3 });
    expect(p1.body.items.map((i: { body: string }) => i.body)).toEqual(['Reseña número 5', 'Reseña número 4']);
    expect(p1.body.items.map((i: { author: string }) => i.author)).toEqual(['u***', 'u***']);

    const p2 = await list(app, '?limit=2&page=2');
    expect(p2.body.items.map((i: { body: string }) => i.body)).toEqual(['Reseña número 3', 'Reseña número 2']);

    const p3 = await list(app, '?limit=2&page=3');
    expect(p3.body.items.map((i: { body: string }) => i.body)).toEqual(['Reseña número 1']);

    const p4 = await list(app, '?limit=2&page=4');
    expect(p4.status).toBe(200);
    expect(p4.body.items).toEqual([]);
    expect(p4.body.total).toBe(5);

    for (const r of [p1, p2, p3, p4]) expectNoLeaks(r.body, ['user1', 'example.com']);
  });

  it('uses defaults page 1 and limit 12', async () => {
    const { app } = setup();
    await seedReviews(app, 3);
    const res = await list(app);
    expect(res.body).toMatchObject({ page: 1, limit: 12, total: 3, totalPages: 1 });
    expect(res.body.items).toHaveLength(3);
  });

  it('accepts the limits page=10000 and limit=50', async () => {
    const { app } = setup();
    expect((await list(app, '?page=10000&limit=50')).status).toBe(200);
    expect((await list(app, '?page=1&limit=1')).status).toBe(200);
  });

  it.each([
    ['page=0', '?page=0'],
    ['page=10001', '?page=10001'],
    ['page=-1', '?page=-1'],
    ['page=abc', '?page=abc'],
    ['page=1.5', '?page=1.5'],
    ['limit=0', '?limit=0'],
    ['limit=51', '?limit=51'],
    ['limit=-5', '?limit=-5'],
    ['limit=1e1', '?limit=1e1'],
    ['page repeated', '?page=1&page=2'],
    ['limit repeated', '?limit=5&limit=6'],
  ])('rejects %s with 400', async (_name, query) => {
    const { app } = setup();
    const res = await list(app, query);
    expect(res.status).toBe(400);
  });
});

describe('reviews - rate limit', () => {
  it('returns 429 on the POST that exceeds the limit, counting 400 and 409, per user', async () => {
    const { app } = setup({ reviewWritePerUser: 3 });
    const a = await register(app, 'rl-a@example.com');
    const b = await register(app, 'rl-b@example.com');

    expect((await post(a, { body: 'Primera reseña' })).status).toBe(201);
    expect((await post(a, { body: 'Repetida' })).status).toBe(409);
    expect((await post(a, { body: 'x' })).status).toBe(400);

    const blocked = await post(a, { body: 'Otra reseña', userId: 'x' }, OTHER_SLUG);
    expect(blocked.status).toBe(429);
    expect(JSON.stringify(blocked.body)).toContain(MSG_RATE);
    expect((await post(a, { body: 'Otra reseña' }, OTHER_SLUG)).status).toBe(429);

    expect((await post(b, { body: 'Reseña de B' })).status).toBe(201);
    expect((await list(app)).status).toBe(200);
    expect((await list(app)).body.total).toBe(2);
  });

  it('does not rate limit anonymous reads with the write limit', async () => {
    const { app } = setup({ reviewWritePerUser: 1 });
    for (let i = 0; i < 5; i += 1) expect((await list(app)).status).toBe(200);
  });
});
