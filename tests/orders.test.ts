import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { SEED_PRODUCTS } from '../src/data/seed-products';
import { createMemoryRepositories } from '../src/repositories/memory';

const EMAIL = 'pedidos@example.com';
const OTHER_EMAIL = 'otro-pedido@example.com';
const PASSWORD = 'Sup3rSecret!pw';
const PINE_SLUG = 'arbol-pino-nevado-180';

beforeAll(() => {
  delete process.env.COOKIE_SECURE;
  delete process.env.COOKIE_SAMESITE;
  process.env.CORS_ORIGIN = 'http://localhost:5173';
  process.env.NODE_ENV = 'test';
});

function setup() {
  const repositories = createMemoryRepositories({ products: SEED_PRODUCTS });
  const app = createApp({ repositories, authRateLimitMax: 1000 });
  return { app };
}

async function register(app: ReturnType<typeof createApp>, email: string) {
  const agent = request.agent(app);
  const res = await agent.post('/auth/register').send({ email, password: PASSWORD });
  expect(res.status).toBe(201);
  return agent;
}

describe('orders', () => {
  it('rejects guests with 401', async () => {
    const { app } = setup();
    const listed = await request(app).get('/orders');
    expect(listed.status).toBe(401);
    expect(listed.body).toEqual({ error: 'No autenticado' });

    const placed = await request(app).post('/orders').send({});
    expect(placed.status).toBe(401);

    const profile = await request(app).get('/profile');
    expect(profile.status).toBe(401);
  });

  it('stores a server total and shows the order only to its owner', async () => {
    const { app } = setup();
    const owner = await register(app, EMAIL);
    const other = await register(app, OTHER_EMAIL);
    const pine = SEED_PRODUCTS.find((product) => product.slug === PINE_SLUG);
    const priceCents = pine?.priceCents ?? 0;

    const missingAddress = await owner.post('/cart/items').send({ productId: PINE_SLUG, quantity: 1 });
    expect(missingAddress.status).toBe(200);
    const blocked = await owner.post('/orders').send({});
    expect(blocked.status).toBe(400);
    expect(blocked.body).toEqual({ error: 'Confirmá tu dirección de envío antes de comprar' });
    await owner.delete(`/cart/items/${missingAddress.body.items[0].id}`);

    const address = {
      street: 'Calle Falsa 123',
      city: 'CABA',
      province: 'Buenos Aires',
      postalCode: 'C1425',
    };
    const saved = await owner.put('/profile/address').send(address);
    expect(saved.status).toBe(200);
    const otherProfile = await other.get('/profile');
    expect(otherProfile.body).toEqual({ email: OTHER_EMAIL, address: null });

    await owner.post('/cart/items').send({ productId: PINE_SLUG, quantity: 2 });
    await owner.post('/cart/coupon').send({ code: 'NAVIDAD10' });

    const subtotal = priceCents * 2;
    const discount = Math.floor(subtotal / 10);
    const placed = await owner.post('/orders').send({
      totalCents: 1,
      status: 'PAID',
      userId: 'someone-else',
      street: 'Otra calle 9',
      city: 'Rosario',
      province: 'Santa Fe',
      postalCode: '2000',
    });
    expect(placed.status).toBe(201);
    expect(placed.body.status).toBe('PENDING_PAYMENT');
    expect(placed.body.subtotalCents).toBe(subtotal);
    expect(placed.body.discountCents).toBe(discount);
    expect(placed.body.totalCents).toBe(subtotal - discount);
    expect(placed.body.coupon).toEqual({ code: 'NAVIDAD10' });
    expect(placed.body.shippingAddress).toEqual(address);
    expect(placed.body.paymentUrl).toBeNull();
    expect(placed.body.items).toHaveLength(1);
    expect(placed.body.items[0].unitPriceCents).toBe(priceCents);
    expect(placed.body.items[0].lineTotalCents).toBe(subtotal);
    expect(placed.body).not.toHaveProperty('userId');

    const cart = await owner.get('/cart');
    expect(cart.body.items).toEqual([]);

    const listed = await owner.get('/orders');
    expect(listed.status).toBe(200);
    expect(listed.body.orders).toHaveLength(1);
    expect(listed.body.orders[0].id).toBe(placed.body.id);

    const own = await owner.get(`/orders/${placed.body.id}`);
    expect(own.status).toBe(200);
    expect(own.body.totalCents).toBe(subtotal - discount);
    expect(own.body.shippingAddress).toEqual(address);

    await owner.put('/profile/address').send({ ...address, street: 'Nueva 456' });
    const unchanged = await owner.get(`/orders/${placed.body.id}`);
    expect(unchanged.body.shippingAddress).toEqual(address);

    const hiddenList = await other.get('/orders');
    expect(hiddenList.status).toBe(200);
    expect(hiddenList.body).toEqual({ orders: [] });

    const hidden = await other.get(`/orders/${placed.body.id}`);
    expect(hidden.status).toBe(404);
    expect(hidden.body).toEqual({ error: 'El pedido no existe' });
  });

  it('rejects an empty cart', async () => {
    const { app } = setup();
    const agent = await register(app, 'vacio@example.com');
    const placed = await agent.post('/orders').send({});
    expect(placed.status).toBe(400);
    expect(placed.body).toEqual({ error: 'El carrito está vacío' });
  });
});
