import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { SEED_PRODUCTS } from '../src/data/seed-products';
import { createMemoryRepositories } from '../src/repositories/memory';

const EMAIL = 'carrito@example.com';
const OTHER_EMAIL = 'otro@example.com';
const PASSWORD = 'Sup3rSecret!pw';
const PINE_SLUG = 'arbol-pino-nevado-180';
const SOLD_OUT_SLUG = 'arbol-abeto-premium-210';

beforeAll(() => {
  delete process.env.COOKIE_SECURE;
  delete process.env.COOKIE_SAMESITE;
  process.env.CORS_ORIGIN = 'http://localhost:5173';
  process.env.NODE_ENV = 'test';
});

function setup() {
  const repositories = createMemoryRepositories({ products: SEED_PRODUCTS });
  const app = createApp({ repositories, authRateLimitMax: 1000 });
  return { app, repositories };
}

async function register(app: ReturnType<typeof createApp>, email: string) {
  const agent = request.agent(app);
  const res = await agent.post('/auth/register').send({ email, password: PASSWORD });
  expect(res.status).toBe(201);
  return agent;
}

describe('cart', () => {
  it('rejects guests with 401', async () => {
    const { app } = setup();
    const res = await request(app).get('/cart');
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'No autenticado' });
  });

  it('adds a product, changes the quantity, removes it, and totals on the server', async () => {
    const { app } = setup();
    const agent = await register(app, EMAIL);
    const pine = SEED_PRODUCTS.find((product) => product.slug === PINE_SLUG);
    expect(pine).toBeDefined();
    const priceCents = pine?.priceCents ?? 0;

    const empty = await agent.get('/cart');
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual({
      items: [],
      subtotalCents: 0,
      discountCents: 0,
      totalCents: 0,
      coupon: null,
    });

    const added = await agent.post('/cart/items').send({ productId: PINE_SLUG, quantity: 2, priceCents: 1 });
    expect(added.status).toBe(200);
    expect(added.body.items).toHaveLength(1);
    expect(added.body.items[0].quantity).toBe(2);
    expect(added.body.items[0].lineTotalCents).toBe(priceCents * 2);
    expect(added.body.items[0].product.priceCents).toBe(priceCents);
    expect(added.body.totalCents).toBe(priceCents * 2);
    expect(added.body.items[0].product).not.toHaveProperty('price');

    const itemId = added.body.items[0].id as string;
    const updated = await agent.patch(`/cart/items/${itemId}`).send({ quantity: 3 });
    expect(updated.status).toBe(200);
    expect(updated.body.items[0].quantity).toBe(3);
    expect(updated.body.totalCents).toBe(priceCents * 3);

    const removed = await agent.delete(`/cart/items/${itemId}`);
    expect(removed.status).toBe(200);
    expect(removed.body).toEqual({
      items: [],
      subtotalCents: 0,
      discountCents: 0,
      totalCents: 0,
      coupon: null,
    });
  });

  it('merges a second add of the same product and rejects quantities above stock', async () => {
    const { app } = setup();
    const agent = await register(app, 'stock@example.com');
    const pine = SEED_PRODUCTS.find((product) => product.slug === PINE_SLUG);
    const stock = pine?.stock ?? 0;

    const first = await agent.post('/cart/items').send({ productId: PINE_SLUG, quantity: stock });
    expect(first.status).toBe(200);
    expect(first.body.items).toHaveLength(1);

    const merged = await agent.post('/cart/items').send({ productId: PINE_SLUG, quantity: 1 });
    expect(merged.status).toBe(409);
    expect(merged.body).toEqual({ error: 'No hay stock suficiente' });
    expect(first.body.totalCents).toBe((pine?.priceCents ?? 0) * stock);

    const still = await agent.get('/cart');
    expect(still.body.items[0].quantity).toBe(stock);
  });

  it('rejects a sold-out product and an unknown product', async () => {
    const { app } = setup();
    const agent = await register(app, 'agotado@example.com');

    const soldOut = await agent.post('/cart/items').send({ productId: SOLD_OUT_SLUG, quantity: 1 });
    expect(soldOut.status).toBe(409);
    expect(soldOut.body).toEqual({ error: 'No hay stock suficiente' });

    const missing = await agent.post('/cart/items').send({ productId: 'no-existe', quantity: 1 });
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: 'Producto no encontrado' });
  });

  it('does not let one customer change another customer cart item', async () => {
    const { app } = setup();
    const owner = await register(app, OTHER_EMAIL);
    const other = await register(app, 'ajeno@example.com');

    const added = await owner.post('/cart/items').send({ productId: PINE_SLUG, quantity: 1 });
    const itemId = added.body.items[0].id as string;

    const patched = await other.patch(`/cart/items/${itemId}`).send({ quantity: 2 });
    expect(patched.status).toBe(404);
    expect(patched.body).toEqual({ error: 'El producto no está en el carrito' });

    const removed = await other.delete(`/cart/items/${itemId}`);
    expect(removed.status).toBe(404);

    const own = await owner.get('/cart');
    expect(own.body.items[0].quantity).toBe(1);
  });

  it('rejects a quantity of zero', async () => {
    const { app } = setup();
    const agent = await register(app, 'cero@example.com');
    const added = await agent.post('/cart/items').send({ productId: PINE_SLUG });
    expect(added.status).toBe(200);
    expect(added.body.items[0].quantity).toBe(1);

    const itemId = added.body.items[0].id as string;
    const updated = await agent.patch(`/cart/items/${itemId}`).send({ quantity: 0 });
    expect(updated.status).toBe(400);
  });

  describe('malformed bodies are rejected in Spanish', () => {
    const BODY_MESSAGE = 'El pedido debe enviarse como un objeto JSON con campos válidos';
    const ENGLISH = /Invalid input|expected|received/i;

    async function withItem(email: string) {
      const { app } = setup();
      const agent = await register(app, email);
      const added = await agent.post('/cart/items').send({ productId: PINE_SLUG, quantity: 1 });
      expect(added.status).toBe(200);
      return { agent, itemId: added.body.items[0].id as string };
    }

    type Send = (agent: Awaited<ReturnType<typeof register>>, itemId: string, body: unknown) => Promise<request.Response>;
    const sendRaw = (req: request.Test, body: unknown) =>
      body === undefined ? req : req.set('Content-Type', 'application/json').send(JSON.stringify(body));

    const routes: Array<[string, Send]> = [
      ['POST /cart/items', (agent, _id, body) => sendRaw(agent.post('/cart/items'), body)],
      ['PATCH /cart/items/:itemId', (agent, id, body) => sendRaw(agent.patch(`/cart/items/${id}`), body)],
      ['POST /cart/coupon', (agent, _id, body) => sendRaw(agent.post('/cart/coupon'), body)],
    ];

    it.each(routes)('%s without a body returns 400 with the exact Spanish message', async (_name, send) => {
      const { agent, itemId } = await withItem('sin-body@example.com');
      const res = await send(agent, itemId, undefined);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: BODY_MESSAGE });
    });

    it.each(routes)('%s with an array body returns 400 with the exact Spanish message', async (_name, send) => {
      const { agent, itemId } = await withItem('array-body@example.com');
      const res = await send(agent, itemId, []);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: BODY_MESSAGE });
    });

    const malformed: unknown[] = [
      undefined,
      [],
      {},
      null,
      'texto',
      5,
      { productId: null },
      { productId: 123 },
      { productId: ['a'] },
      { productId: { a: 1 } },
      { productId: PINE_SLUG, quantity: null },
      { productId: PINE_SLUG, quantity: '2' },
      { productId: PINE_SLUG, quantity: 1.5 },
      { productId: PINE_SLUG, quantity: -1 },
      { productId: PINE_SLUG, quantity: 0 },
      { quantity: null },
      { quantity: '2' },
      { quantity: [] },
      { quantity: 1001 },
      { code: null },
      { code: 123 },
      { code: [] },
      { code: '' },
      { code: 'con espacios!' },
    ];

    it.each(routes)('%s never returns zod English text for malformed bodies', async (_name, send) => {
      const { agent, itemId } = await withItem('bateria@example.com');
      for (const body of malformed) {
        const res = await send(agent, itemId, body);
        expect(res.status, JSON.stringify(body)).toBeLessThan(500);
        expect(typeof res.body.error, JSON.stringify(body)).toBe('string');
        expect(res.body.error, JSON.stringify(body)).not.toMatch(ENGLISH);
      }
    });

    it('ignores extra fields such as priceCents and does not 500', async () => {
      const { agent } = await withItem('extra@example.com');
      const res = await agent.post('/cart/items').send({ productId: PINE_SLUG, quantity: 1, priceCents: 1, userId: 'x' });
      expect(res.status).toBe(200);
    });

    it.each([
      ['uppercase', 'ARBOL-PINO'],
      ['encoded slash in the body', 'a%2Fb'],
      ['too long', 'a'.repeat(101)],
      ['with a slash', 'a/b'],
    ])('POST /cart/items rejects a malformed productId (%s) with 400 in Spanish', async (_name, productId) => {
      const { agent } = await withItem('slug-malo@example.com');
      const res = await agent.post('/cart/items').send({ productId, quantity: 1 });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'El producto no es válido' });
    });
  });

  it('applies a valid coupon once and rejects an invalid or repeated code', async () => {
    const { app } = setup();
    const agent = await register(app, 'cupon@example.com');
    const pine = SEED_PRODUCTS.find((product) => product.slug === PINE_SLUG);
    const subtotal = (pine?.priceCents ?? 0) * 2;

    await agent.post('/cart/items').send({ productId: PINE_SLUG, quantity: 2 });

    const invalid = await agent.post('/cart/coupon').send({ code: 'NO-EXISTE', discountCents: 1 });
    expect(invalid.status).toBe(400);
    expect(invalid.body).toEqual({ error: 'El cupón no es válido' });

    const applied = await agent.post('/cart/coupon').send({ code: 'navidad10', discountCents: 999999 });
    expect(applied.status).toBe(200);
    expect(applied.body.coupon).toEqual({ code: 'NAVIDAD10' });
    expect(applied.body.subtotalCents).toBe(subtotal);
    expect(applied.body.discountCents).toBe(Math.floor(subtotal / 10));
    expect(applied.body.totalCents).toBe(subtotal - Math.floor(subtotal / 10));

    const again = await agent.post('/cart/coupon').send({ code: 'NAVIDAD10' });
    expect(again.status).toBe(409);
    expect(again.body).toEqual({ error: 'El cupón ya está aplicado en esta compra' });

    const still = await agent.get('/cart');
    expect(still.body.totalCents).toBe(applied.body.totalCents);
  });
});
