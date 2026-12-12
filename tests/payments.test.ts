import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  ADDRESS,
  COUPON,
  NOTIFICATION_URL,
  PRODUCT_A,
  PRODUCT_B,
  WEBHOOK_SECRET,
  checkoutOk,
  getOrder,
  payViaWebhook,
  readyCustomer,
  registerPayment,
  sendWebhook,
  setupShop,
  stockOf,
} from './helpers/shop';

beforeAll(() => {
  delete process.env.COOKIE_SECURE;
  delete process.env.COOKIE_SAMESITE;
  process.env.CORS_ORIGIN = 'http://localhost:5173';
  process.env.NODE_ENV = 'test';
});

describe('full purchase journey (what the mentor walks through)', () => {
  it('registers, saves an address, fills the cart, applies a coupon, checks out and is paid only after the signed webhook', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(
      shop,
      [
        [PRODUCT_A.slug, 2],
        [PRODUCT_B.slug, 1],
      ],
      { coupon: true },
    );
    const stockA = await stockOf(shop, PRODUCT_A.slug);
    const stockB = await stockOf(shop, PRODUCT_B.slug);

    const subtotal = PRODUCT_A.priceCents * 2 + PRODUCT_B.priceCents;
    const discount = Math.floor((subtotal * 10) / 100);
    const total = subtotal - discount;

    const res = await agent.post('/checkout').send({});
    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(typeof res.body.initPoint).toBe('string');
    const order = res.body.order;
    expect(order.status).toBe('PENDING_PAYMENT');
    expect(order.statusLabel).toBe('Pendiente de pago');
    expect(order.subtotalCents).toBe(subtotal);
    expect(order.discountCents).toBe(discount);
    expect(order.totalCents).toBe(total);
    expect(order.couponCode).toBe(COUPON);
    expect(order.currency).toBe('ARS');
    expect(order.paidAt).toBeNull();
    expect(order.shippingAddress).toEqual(ADDRESS);

    // The preference sent to the gateway: one item, server total, ARS, order id as reference.
    expect(shop.fake.state.preferences).toHaveLength(1);
    const pref = shop.fake.state.preferences[0]!;
    expect(pref.orderId).toBe(order.id);
    expect(pref.totalCents).toBe(total);
    expect(pref.notificationUrl).toBe(NOTIFICATION_URL);

    // Still pending, cart intact, stock untouched before the payment is confirmed.
    expect((await getOrder(agent, order.id)).status).toBe('PENDING_PAYMENT');
    expect((await agent.get('/cart')).body.items).toHaveLength(2);
    expect(await stockOf(shop, PRODUCT_A.slug)).toBe(stockA);

    const hook = await payViaWebhook(shop, order);
    expect(hook.body).toEqual({ received: true });

    const paid = await getOrder(agent, order.id);
    expect(paid.status).toBe('PAID');
    expect(paid.statusLabel).toBe('Pagada');
    expect(paid.paidAt).not.toBeNull();
    expect(await stockOf(shop, PRODUCT_A.slug)).toBe(stockA - 2);
    expect(await stockOf(shop, PRODUCT_B.slug)).toBe(stockB - 1);

    const cart = await agent.get('/cart');
    expect(cart.body.items).toEqual([]);
    expect(cart.body.coupon).toBeNull();
    expect(cart.body.totalCents).toBe(0);
  });

  it('sends the gateway a single item whose unit price is total/100 (checked through the preference input)', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop, [[PRODUCT_A.slug, 3]]);
    const order = await checkoutOk(agent);
    const pref = shop.fake.state.preferences[0]!;
    expect(pref.totalCents).toBe(PRODUCT_A.priceCents * 3);
    expect(pref.totalCents / 100).toBe(order.totalCents / 100);
    expect(pref.backUrls.success.startsWith('https://shop.test/')).toBe(true);
    expect(pref.backUrls.success).toContain(order.id);
  });
});

describe('the client can never mark an order as paid', () => {
  it('has no client-facing route that marks an order as paid', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop);
    const order = await checkoutOk(agent);
    const attempts: Array<[string, string]> = [
      ['post', `/orders/${order.id}/pay`],
      ['post', `/orders/${order.id}/paid`],
      ['post', `/orders/${order.id}/confirm`],
      ['post', '/payments/confirm'],
      ['post', '/checkout/confirm'],
      ['put', `/orders/${order.id}`],
      ['patch', `/orders/${order.id}`],
      ['post', `/orders/${order.id}`],
    ];
    for (const [method, path] of attempts) {
      const res = await (agent as unknown as Record<string, (p: string) => request.Test>)[method]!(path).send({
        status: 'PAID',
        paid: true,
      });
      expect(res.status, `${method} ${path}`).toBeGreaterThanOrEqual(400);
    }
    expect((await getOrder(agent, order.id)).status).toBe('PENDING_PAYMENT');
  });

  it('rejects a webhook without x-signature with 401 and leaves the order pending', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop);
    const order = await checkoutOk(agent);
    registerPayment(shop, order, '123');

    const res = await sendWebhook(shop.app, { header: null });
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'Firma inválida' });
    expect(shop.fake.state.getPaymentCalls).toEqual([]);
    expect((await getOrder(agent, order.id)).status).toBe('PENDING_PAYMENT');
  });

  it('rejects a webhook with a wrong v1 with 401 and leaves the order pending', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop);
    const order = await checkoutOk(agent);
    registerPayment(shop, order, '123');

    const res = await sendWebhook(shop.app, { header: `ts=1700000000,v1=${'0'.repeat(64)}` });
    expect(res.status).toBe(401);
    expect(shop.fake.state.getPaymentCalls).toEqual([]);
    expect((await getOrder(agent, order.id)).status).toBe('PENDING_PAYMENT');
  });

  it('rejects a webhook signed with another secret', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop);
    const order = await checkoutOk(agent);
    registerPayment(shop, order, '123');

    const res = await sendWebhook(shop.app, { secret: `${WEBHOOK_SECRET}-otro` });
    expect(res.status).toBe(401);
    expect((await getOrder(agent, order.id)).status).toBe('PENDING_PAYMENT');
  });

  it('rejects a webhook whose data.id was changed in the URL after signing', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop);
    const order = await checkoutOk(agent);
    registerPayment(shop, order, '124');

    const res = await sendWebhook(shop.app, { dataId: '123', urlDataId: '124' });
    expect(res.status).toBe(401);
    expect(shop.fake.state.getPaymentCalls).toEqual([]);
    expect((await getOrder(agent, order.id)).status).toBe('PENDING_PAYMENT');
  });

  it('rejects a webhook whose x-request-id differs from the signed one', async () => {
    const shop = setupShop();
    const res = await sendWebhook(shop.app, { reqId: 'req-1' }).set('x-request-id', 'req-2');
    expect(res.status).toBe(401);
  });

  it('accepts a webhook signed without x-request-id (manifest without that part)', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop);
    const order = await checkoutOk(agent);
    registerPayment(shop, order, '123');

    const res = await sendWebhook(shop.app, { reqId: null });
    expect(res.status).toBe(200);
    expect((await getOrder(agent, order.id)).status).toBe('PAID');
  });

  it('does not trust the webhook body: a body saying approved does not pay when the gateway says pending', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop);
    const order = await checkoutOk(agent);
    registerPayment(shop, order, '123', { status: 'pending' });

    const res = await sendWebhook(shop.app, {
      body: {
        type: 'payment',
        status: 'approved',
        data: { id: '123', status: 'approved', external_reference: order.id, transaction_amount: order.totalCents / 100 },
      },
    });
    expect(res.status).toBe(200);
    expect(shop.fake.state.getPaymentCalls).toEqual(['123']);
    expect((await getOrder(agent, order.id)).status).toBe('PENDING_PAYMENT');
  });

  it('answers 200 without querying the gateway for a valid signature on a non-payment event', async () => {
    const shop = setupShop();
    const res = await sendWebhook(shop.app, { type: 'merchant_order' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
    expect(shop.fake.state.getPaymentCalls).toEqual([]);
  });

  it('answers 502 when the gateway is down while confirming a signed webhook', async () => {
    const shop = setupShop();
    shop.fake.state.failGet = true;
    const res = await sendWebhook(shop.app);
    expect(res.status).toBe(502);
    expect(JSON.stringify(res.body)).not.toMatch(/Payment gateway request failed/);
  });
});

describe('payment confirmation rejections (signed webhook, order stays pending)', () => {
  const cases: Array<[string, (orderId: string, total: number) => object | null]> = [
    ['the payment is pending', () => ({ status: 'pending' })],
    ['the payment is rejected', () => ({ status: 'rejected' })],
    ['the payment is in process', () => ({ status: 'in_process' })],
    ['the amount is one cent lower', (_id, total) => ({ transactionAmount: (total - 1) / 100 })],
    ['the amount is one cent higher', (_id, total) => ({ transactionAmount: (total + 1) / 100 })],
    ['the currency is USD', () => ({ currencyId: 'USD' })],
    ['the external reference does not exist', () => ({ externalReference: 'no-existe-123' })],
    ['the external reference is missing', () => ({ externalReference: null })],
    ['the gateway does not know the payment', () => null],
  ];

  it.each(cases)('keeps the order PENDING_PAYMENT when %s, answers 200 and changes nothing', async (_name, override) => {
    const shop = setupShop();
    const agent = await readyCustomer(shop, [[PRODUCT_A.slug, 2]]);
    const order = await checkoutOk(agent);
    const stock = await stockOf(shop, PRODUCT_A.slug);
    const patch = override(order.id, order.totalCents);
    if (patch) registerPayment(shop, order, '123', patch);

    const res = await sendWebhook(shop.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });

    const after = await getOrder(agent, order.id);
    expect(after.status).toBe('PENDING_PAYMENT');
    expect(after.paidAt).toBeNull();
    expect(await stockOf(shop, PRODUCT_A.slug)).toBe(stock);
    expect((await agent.get('/cart')).body.items).toHaveLength(1);
  });

  it('pays when the amount matches exactly after rounding pesos with decimals to cents', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop, [[PRODUCT_A.slug, 1], [PRODUCT_B.slug, 1]], { coupon: true });
    const order = await checkoutOk(agent);
    registerPayment(shop, order, '123', { transactionAmount: Number((order.totalCents / 100).toFixed(2)) });
    expect((await sendWebhook(shop.app)).status).toBe(200);
    expect((await getOrder(agent, order.id)).status).toBe('PAID');
  });

  it('does not let a payment for order A (right amount) pay order B', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop, [[PRODUCT_A.slug, 1]]);
    const orderA = await checkoutOk(agent);
    const orderB = await checkoutOk(agent);
    registerPayment(shop, orderA, '123');
    await sendWebhook(shop.app);
    expect((await getOrder(agent, orderA.id)).status).toBe('PAID');
    expect((await getOrder(agent, orderB.id)).status).toBe('PENDING_PAYMENT');
  });
});

describe('payment idempotency', () => {
  it('discounts stock only once when the same webhook arrives repeatedly', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop, [[PRODUCT_A.slug, 2]]);
    const stock = await stockOf(shop, PRODUCT_A.slug);
    const order = await checkoutOk(agent);
    registerPayment(shop, order, '123');

    const first = await sendWebhook(shop.app);
    const paidAt = (await getOrder(agent, order.id)).paidAt;
    const second = await sendWebhook(shop.app);
    const third = await sendWebhook(shop.app);

    expect([first.status, second.status, third.status]).toEqual([200, 200, 200]);
    expect(await stockOf(shop, PRODUCT_A.slug)).toBe(stock - 2);
    const after = await getOrder(agent, order.id);
    expect(after.status).toBe('PAID');
    expect(after.paidAt).toBe(paidAt);
    expect((await agent.get('/orders')).body.total).toBe(1);
  });

  it('handles concurrent identical webhooks with a single stock discount', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop, [[PRODUCT_A.slug, 1]]);
    const stock = await stockOf(shop, PRODUCT_A.slug);
    const order = await checkoutOk(agent);
    registerPayment(shop, order, '123');

    const results = await Promise.all([sendWebhook(shop.app), sendWebhook(shop.app), sendWebhook(shop.app)]);
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await stockOf(shop, PRODUCT_A.slug)).toBe(stock - 1);
  });

  it('does not pay a second order with a payment id already used by another order', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop, [[PRODUCT_A.slug, 1]]);
    const first = await checkoutOk(agent);
    const second = await checkoutOk(agent);

    registerPayment(shop, first, '777');
    expect((await sendWebhook(shop.app, { dataId: '777' })).status).toBe(200);
    expect((await getOrder(agent, first.id)).status).toBe('PAID');
    const stockAfterFirst = await stockOf(shop, PRODUCT_A.slug);

    // Same payment id, now claiming to belong to the second order (same total).
    registerPayment(shop, second, '777');
    const res = await sendWebhook(shop.app, { dataId: '777' });
    expect(res.status).toBe(200);
    expect((await getOrder(agent, second.id)).status).toBe('PENDING_PAYMENT');
    expect(await stockOf(shop, PRODUCT_A.slug)).toBe(stockAfterFirst);
  });

  it('keeps a paid order PAID if a later webhook for it reports a rejected payment', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop);
    const order = await checkoutOk(agent);
    await payViaWebhook(shop, order, '123');
    registerPayment(shop, order, '123', { status: 'rejected' });
    await sendWebhook(shop.app);
    expect((await getOrder(agent, order.id)).status).toBe('PAID');
  });
});

describe('POST /orders/:id/refresh-payment', () => {
  it('marks the order as paid for its owner when the gateway has an approved payment', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop, [[PRODUCT_A.slug, 1]]);
    const stock = await stockOf(shop, PRODUCT_A.slug);
    const order = await checkoutOk(agent);
    shop.fake.state.approvedByRef.set(order.id, {
      id: '900',
      status: 'approved',
      externalReference: order.id,
      transactionAmount: order.totalCents / 100,
      currencyId: 'ARS',
    });

    const res = await agent.post(`/orders/${order.id}/refresh-payment`).send({});
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.body.order.status).toBe('PAID');
    expect(res.body.order.statusLabel).toBe('Pagada');
    expect(shop.fake.state.findCalls).toEqual([order.id]);
    expect(await stockOf(shop, PRODUCT_A.slug)).toBe(stock - 1);

    // A second refresh does not discount stock again.
    const again = await agent.post(`/orders/${order.id}/refresh-payment`);
    expect(again.status).toBe(200);
    expect(await stockOf(shop, PRODUCT_A.slug)).toBe(stock - 1);
  });

  it('answers 200 and keeps the order pending when there is no payment', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop);
    const order = await checkoutOk(agent);
    const res = await agent.post(`/orders/${order.id}/refresh-payment`).send({});
    expect(res.status).toBe(200);
    expect(res.body.order.status).toBe('PENDING_PAYMENT');
  });

  it('does not pay when the approved payment has a different amount', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop);
    const order = await checkoutOk(agent);
    shop.fake.state.approvedByRef.set(order.id, {
      id: '901',
      status: 'approved',
      externalReference: order.id,
      transactionAmount: (order.totalCents - 1) / 100,
      currencyId: 'ARS',
    });
    const res = await agent.post(`/orders/${order.id}/refresh-payment`).send({});
    expect(res.status).toBe(200);
    expect(res.body.order.status).toBe('PENDING_PAYMENT');
  });

  it('answers 404 to another user and does not query the gateway nor change the order', async () => {
    const shop = setupShop();
    const owner = await readyCustomer(shop);
    const other = await readyCustomer(shop);
    const order = await checkoutOk(owner);
    shop.fake.state.approvedByRef.set(order.id, {
      id: '902',
      status: 'approved',
      externalReference: order.id,
      transactionAmount: order.totalCents / 100,
      currencyId: 'ARS',
    });

    const res = await other.post(`/orders/${order.id}/refresh-payment`).send({});
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Pedido no encontrado' });
    expect(shop.fake.state.findCalls).toEqual([]);
    expect((await getOrder(owner, order.id)).status).toBe('PENDING_PAYMENT');
  });

  it('rejects guests with 401 and a non-empty body with 400', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop);
    const order = await checkoutOk(agent);
    expect((await request(shop.app).post(`/orders/${order.id}/refresh-payment`)).status).toBe(401);
    const res = await agent.post(`/orders/${order.id}/refresh-payment`).send({ status: 'PAID' });
    expect(res.status).toBe(400);
    expect(shop.fake.state.findCalls).toEqual([]);
    expect((await getOrder(agent, order.id)).status).toBe('PENDING_PAYMENT');
  });

  it('answers 404 for a malformed or unknown order id', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop);
    for (const id of ['NOPE', 'a%20b', '00000000-0000-4000-8000-000000000000']) {
      const res = await agent.post(`/orders/${id}/refresh-payment`).send({});
      expect(res.status, id).toBe(404);
    }
  });

  it('answers 502 with a generic message when the gateway fails', async () => {
    const shop = setupShop();
    const agent = await readyCustomer(shop);
    const order = await checkoutOk(agent);
    shop.fake.state.failFind = true;
    const res = await agent.post(`/orders/${order.id}/refresh-payment`).send({});
    expect(res.status).toBe(502);
    expect(JSON.stringify(res.body)).not.toMatch(/Payment gateway request failed/);
    expect((await getOrder(agent, order.id)).status).toBe('PENDING_PAYMENT');
  });

  it('rate limits refresh-payment per user', async () => {
    const shop = setupShop({ rateLimits: { paymentRefreshPerUser: 2 } });
    const agent = await readyCustomer(shop);
    const order = await checkoutOk(agent);
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) statuses.push((await agent.post(`/orders/${order.id}/refresh-payment`).send({})).status);
    expect(statuses).toEqual([200, 200, 429]);
  });
});

describe('stock shortage at payment time', () => {
  it('pays both orders of the last unit, never lets stock go below 0 and does not expose stockShortage', async () => {
    const shop = setupShop();
    const product = await shop.repositories.products.findActiveByIdOrSlug(PRODUCT_A.slug);
    await shop.repositories.products.update(product!.id, { stock: 1 });

    const a = await readyCustomer(shop, [[PRODUCT_A.slug, 1]]);
    const b = await readyCustomer(shop, [[PRODUCT_A.slug, 1]]);
    const orderA = await checkoutOk(a);
    const orderB = await checkoutOk(b);

    await payViaWebhook(shop, orderA, '1001');
    await payViaWebhook(shop, orderB, '1002');

    const paidA = await a.get(`/orders/${orderA.id}`);
    const paidB = await b.get(`/orders/${orderB.id}`);
    expect(paidA.body.order.status).toBe('PAID');
    expect(paidB.body.order.status).toBe('PAID');
    expect(await stockOf(shop, PRODUCT_A.slug)).toBe(0);
    expect(JSON.stringify(paidA.body)).not.toMatch(/stockShortage/i);
    expect(JSON.stringify(paidB.body)).not.toMatch(/stockShortage/i);
    expect(JSON.stringify((await b.get('/orders')).body)).not.toMatch(/stockShortage/i);

    // Internally the second order is flagged.
    const flags = [
      (await shop.repositories.orders.findById(orderA.id))?.stockShortage,
      (await shop.repositories.orders.findById(orderB.id))?.stockShortage,
    ];
    expect(flags.filter(Boolean)).toHaveLength(1);
  });
});
