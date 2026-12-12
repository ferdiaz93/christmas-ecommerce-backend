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
