import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  ADDRESS,
  NEW_ADDRESS,
  PRODUCT_A,
  PRODUCT_B,
  addToCart,
  checkout,
  checkoutOk,
  getOrder,
  payViaWebhook,
  readyCustomer,
  register,
  saveAddress,
  setupShop,
} from './helpers/shop';

beforeAll(() => {
  delete process.env.COOKIE_SECURE;
  delete process.env.COOKIE_SAMESITE;
  process.env.CORS_ORIGIN = 'http://localhost:5173';
  process.env.NODE_ENV = 'test';
});

const ORDER_KEYS = [
  'couponCode',
  'createdAt',
  'currency',
  'discountCents',
  'id',
  'items',
  'paidAt',
  'shippingAddress',
  'status',
  'statusLabel',
  'subtotalCents',
  'totalCents',
];
const ITEM_KEYS = ['lineTotalCents', 'productName', 'productSlug', 'quantity', 'unitPriceCents'];
const ADDRESS_KEYS = ['apartment', 'city', 'notes', 'phone', 'postalCode', 'province', 'recipientName', 'street'];

describe('POST /checkout', () => {
  it('creates a pending order from the server cart and does not empty the cart', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop, [[PRODUCT_A.slug, 2]]);
    const res = await agent.post('/checkout'); // no body at all
    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.body.initPoint).toBe('https://mp.test/init/1');
    expect(res.body.order.status).toBe('PENDING_PAYMENT');
    expect(res.body.order.items).toEqual([
      {
        productName: PRODUCT_A.name,
        productSlug: PRODUCT_A.slug,
        unitPriceCents: PRODUCT_A.priceCents,
        quantity: 2,
        lineTotalCents: PRODUCT_A.priceCents * 2,
      },
    ]);
    expect(res.body.order.totalCents).toBe(PRODUCT_A.priceCents * 2);
    expect((await agent.get('/cart')).body.items).toHaveLength(1);
  });

  it('accepts an empty JSON object as body', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop);
    expect((await agent.post('/checkout').send({})).status).toBe(201);
  });

  // Documented behavior: any non-empty body is a 400 (it is NOT silently ignored) and no order is created.
  it.each([
    ['status', { status: 'PAID' }],
    ['totalCents', { totalCents: 1 }],
    ['priceCents', { priceCents: 1 }],
    ['userId', { userId: 'otro-usuario' }],
    ['an array', [1]],
  ])('rejects a body with %s using 400 and creates no order', async (_name, body) => {
    const shop = setupShop();
    const agent = await readyCustomer(shop);
    const res = await agent.post('/checkout').send(body);
    expect(res.status).toBe(400);
    expect((await agent.get('/orders')).body.total).toBe(0);
    expect(shop.fake.state.preferences).toHaveLength(0);
  });

  it('uses the server price even if the product price changes after adding to the cart', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop, [[PRODUCT_A.slug, 1]]);
    const product = await shop.repositories.products.findActiveByIdOrSlug(PRODUCT_A.slug);
    await shop.repositories.products.update(product!.id, { priceCents: PRODUCT_A.priceCents + 5000 });
    const order = await checkoutOk(agent);
    expect(order.totalCents).toBe(PRODUCT_A.priceCents + 5000);
  });

  it('rejects an empty cart with 400', async () => {
    const shop = setupShop();
    const agent = await register(shop.app);
    await saveAddress(agent);
    const res = await checkout(agent);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Tu carrito está vacío' });
  });

  it('rejects a user without shipping address with 400', async () => {
    const shop = setupShop();
    const agent = await register(shop.app);
    await addToCart(agent, PRODUCT_A.slug, 1);
    const res = await checkout(agent);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Completá tu dirección de envío en el perfil' });
    expect(shop.fake.state.preferences).toHaveLength(0);
  });

  it('rejects with 409 when the cart quantity exceeds the stock (stock lowered after adding)', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop, [[PRODUCT_A.slug, 3]]);
    const product = await shop.repositories.products.findActiveByIdOrSlug(PRODUCT_A.slug);
    await shop.repositories.products.update(product!.id, { stock: 2 });
    const res = await checkout(agent);
    expect(res.status).toBe(409);
    expect(res.body.error).toContain(PRODUCT_A.name);
    expect((await agent.get('/orders')).body.total).toBe(0);
    expect(shop.fake.state.preferences).toHaveLength(0);
  });

  it('rejects guests with 401', async () => {
    const shop = setupShop();
    const res = await request(shop.app).post('/checkout').send({});
    expect(res.status).toBe(401);
  });

  it('rejects a foreign Origin with 403 (CSRF) and creates no order', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop);
    const res = await agent.post('/checkout').set('Origin', 'https://evil.example').send({});
    expect(res.status).toBe(403);
    expect((await agent.get('/orders')).body.total).toBe(0);
  });

  it('accepts the configured Origin', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop);
    const res = await agent.post('/checkout').set('Origin', 'http://localhost:5173').send({});
    expect(res.status).toBe(201);
  });

  it('answers 502 with a generic message when the gateway fails', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop);
    shop.fake.state.failCreate = true;
    const res = await checkout(agent);
    expect(res.status).toBe(502);
    expect(typeof res.body.error).toBe('string');
    expect(Object.keys(res.body)).toEqual(['error']);
    expect(res.body.error).not.toMatch(/Payment gateway request failed|PaymentGatewayError|stack|at /);
  });

  // Documented current behavior: the order is created BEFORE the preference, so a gateway failure
  // leaves an orphan pending order (no preference id). The cart is kept, so the user can retry.
  it('documents that a gateway failure leaves an orphan pending order and keeps the cart', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop);
    shop.fake.state.failCreate = true;
    expect((await checkout(agent)).status).toBe(502);

    const list = await agent.get('/orders');
    expect(list.body.total).toBe(1);
    expect(list.body.items[0].status).toBe('PENDING_PAYMENT');
    expect((await agent.get('/cart')).body.items).toHaveLength(1);

    shop.fake.state.failCreate = false;
    expect((await checkout(agent)).status).toBe(201);
  });

  it('rate limits checkout per user (checkoutPerUser) without affecting other users', async () => {
    const shop = setupShop({ rateLimits: { checkoutPerUser: 2 } });
    const agent = await readyCustomer(shop);
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) statuses.push((await checkout(agent)).status);
    expect(statuses).toEqual([201, 201, 429]);

    const other = await readyCustomer(shop);
    expect((await checkout(other)).status).toBe(201);
  });
});

describe('GET /orders and GET /orders/:id', () => {
  it('rejects guests with 401', async () => {
    const shop = setupShop();
    expect((await request(shop.app).get('/orders')).status).toBe(401);
    expect((await request(shop.app).get('/orders/abc')).status).toBe(401);
  });

  it('returns an empty page for a user without orders', async () => {
    const shop = setupShop();
    const agent = await register(shop.app);
    const res = await agent.get('/orders');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [], page: 1, limit: res.body.limit, total: 0, totalPages: 0 });
  });

  it('shows each customer only their own orders', async () => {
    const shop = setupShop();
    const a = await readyCustomer(shop, [[PRODUCT_A.slug, 1]]);
    const b = await readyCustomer(shop, [[PRODUCT_B.slug, 1]]);
    const orderA1 = await checkoutOk(a);
    const orderA2 = await checkoutOk(a);
    const orderB = await checkoutOk(b);

    const listA = await a.get('/orders');
    const listB = await b.get('/orders');
    expect(listA.headers['cache-control']).toContain('no-store');
    expect(listA.body.total).toBe(2);
    expect(listA.body.items.map((o: { id: string }) => o.id).sort()).toEqual([orderA1.id, orderA2.id].sort());
    expect(listB.body.total).toBe(1);
    expect(listB.body.items[0].id).toBe(orderB.id);
    expect(listB.body.items[0].items[0].productSlug).toBe(PRODUCT_B.slug);
  });

  it('answers 404 "Pedido no encontrado" when asking for another customer order, same as a nonexistent one', async () => {
    const shop = setupShop();
    const a = await readyCustomer(shop);
    const b = await readyCustomer(shop);
    const orderA = await checkoutOk(a);

    const foreign = await b.get(`/orders/${orderA.id}`);
    const missing = await b.get('/orders/00000000-0000-4000-8000-000000000000');
    expect(foreign.status).toBe(404);
    expect(foreign.body).toEqual({ error: 'Pedido no encontrado' });
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual(foreign.body);
    expect(foreign.headers['cache-control']).toContain('no-store');

    const own = await a.get(`/orders/${orderA.id}`);
    expect(own.status).toBe(200);
    expect(own.body.order.id).toBe(orderA.id);
  });

  it('keeps customers isolated after payment too', async () => {
    const shop = setupShop();
    const a = await readyCustomer(shop);
    const b = await readyCustomer(shop);
    const orderA = await checkoutOk(a);
    await payViaWebhook(shop, orderA);
    expect((await b.get(`/orders/${orderA.id}`)).status).toBe(404);
    expect((await b.get('/orders')).body.total).toBe(0);
    expect((await a.get('/orders')).body.items[0].status).toBe('PAID');
  });

  it.each(['NOPE', 'UPPERCASE-ID', 'a%20b', '..', 'x'.repeat(101), '%00'])(
    'answers 404 for the malformed id %s',
    async (id) => {
      const shop = setupShop();
      const agent = await register(shop.app);
      const res = await agent.get(`/orders/${id}`);
      expect(res.status).toBe(404);
    },
  );

  it('paginates with the newest orders first', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop);
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await checkoutOk(agent)).id);

    const page1 = await agent.get('/orders?page=1&limit=2');
    expect(page1.status).toBe(200);
    expect(page1.body).toMatchObject({ page: 1, limit: 2, total: 3, totalPages: 2 });
    expect(page1.body.items.map((o: { id: string }) => o.id)).toEqual([ids[2], ids[1]]);

    const page2 = await agent.get('/orders?page=2&limit=2');
    expect(page2.body.items.map((o: { id: string }) => o.id)).toEqual([ids[0]]);

    const beyond = await agent.get('/orders?page=3&limit=2');
    expect(beyond.status).toBe(200);
    expect(beyond.body.items).toEqual([]);
    expect(beyond.body.total).toBe(3);
  });

  it.each(['page=0', 'page=abc', 'limit=0', 'limit=-1', 'limit=1.5', 'page=1&page=2', 'limit=999999'])(
    'rejects the invalid query "%s" with 400',
    async (query) => {
      const shop = setupShop();
      const agent = await register(shop.app);
      const res = await agent.get(`/orders?${query}`);
      expect(res.status).toBe(400);
      expect(typeof res.body.error).toBe('string');
    },
  );
});

describe('shipping address reflected in the order', () => {
  it('copies the profile address into the order', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop);
    const order = await checkoutOk(agent);
    expect(order.shippingAddress).toEqual(ADDRESS);
    expect((await getOrder(agent, order.id)).shippingAddress).toEqual(ADDRESS);
  });

  it('keeps the old address in an existing order after editing the profile and uses the new one for new orders', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop);
    const first = await checkoutOk(agent);

    await saveAddress(agent, NEW_ADDRESS);
    const second = await checkoutOk(agent);

    expect((await getOrder(agent, first.id)).shippingAddress).toEqual(ADDRESS);
    expect(second.shippingAddress).toEqual(NEW_ADDRESS);
    expect((await getOrder(agent, second.id)).shippingAddress).toEqual(NEW_ADDRESS);
    const list = await agent.get('/orders');
    expect(list.body.items[0].shippingAddress).toEqual(NEW_ADDRESS);
    expect(list.body.items[1].shippingAddress).toEqual(ADDRESS);
  });

  it('keeps the address of a paid order unchanged after editing the profile', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop);
    const order = await checkoutOk(agent);
    await payViaWebhook(shop, order);
    await saveAddress(agent, NEW_ADDRESS);
    expect((await getOrder(agent, order.id)).shippingAddress).toEqual(ADDRESS);
  });
});

describe('public order shape (no leaks)', () => {
  it('exposes exactly the public fields and never internal ones', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop, [[PRODUCT_A.slug, 1]], { coupon: true });
    const res = await agent.post('/checkout').send({});
    expect(res.status).toBe(201);
    expect(Object.keys(res.body).sort()).toEqual(['initPoint', 'order']);
    expect(Object.keys(res.body.order).sort()).toEqual(ORDER_KEYS);
    expect(Object.keys(res.body.order.items[0]).sort()).toEqual(ITEM_KEYS);
    expect(Object.keys(res.body.order.shippingAddress).sort()).toEqual(ADDRESS_KEYS);

    await payViaWebhook(shop, res.body.order);
    const detail = await agent.get(`/orders/${res.body.order.id}`);
    const list = await agent.get('/orders');
    expect(Object.keys(detail.body.order).sort()).toEqual(ORDER_KEYS);
    expect(Object.keys(list.body.items[0]).sort()).toEqual(ORDER_KEYS);
    expect(Object.keys(list.body).sort()).toEqual(['items', 'limit', 'page', 'total', 'totalPages']);

    for (const body of [res.body, detail.body, list.body]) {
      const text = JSON.stringify(body);
      expect(text).not.toMatch(/userId|mpPreferenceId|mpPaymentId|stockShortage|passwordHash|pref-1/);
    }
    for (const r of [res, detail, list]) expect(r.headers['cache-control']).toContain('no-store');
  });
});
