import { createHmac } from 'node:crypto';
import { expect } from 'vitest';
import request from 'supertest';
import { createApp, type AppDependencies } from '../../src/app';
import { SEED_PRODUCTS } from '../../src/data/seed-products';
import { createMemoryRepositories } from '../../src/repositories/memory';
import {
  PaymentGatewayError,
  type CreatePreferenceInput,
  type GatewayPayment,
  type PaymentGateway,
} from '../../src/services/payment-gateway';

export const PASSWORD = 'Sup3rSecret!pw';
export const ORIGIN = 'http://localhost:5173';
export const WEBHOOK_SECRET = 's3cret-123';
export const NOTIFICATION_URL = 'https://api.test/payments/webhook';
export const FRONTEND_URL = 'https://shop.test';
export const COUPON = 'NAVIDAD10';

export const ADDRESS = {
  recipientName: 'Ana Pérez',
  phone: '+54 11 5555-1234',
  street: 'Av. Siempreviva 742',
  apartment: '3B',
  city: 'Buenos Aires',
  province: 'CABA',
  postalCode: 'C1425ABC',
  notes: 'Tocar timbre',
};

export const NEW_ADDRESS = {
  recipientName: 'Beto Gómez',
  phone: '+54 351 444-9999',
  street: 'Calle Falsa 123',
  apartment: null,
  city: 'Córdoba',
  province: 'Córdoba',
  postalCode: 'X5000ABC',
  notes: null,
};

const stocked = SEED_PRODUCTS.filter((p) => p.stock >= 3);
export const PRODUCT_A = stocked[0]!;
export const PRODUCT_B = stocked[1]!;

/** Fake Mercado Pago: records what it receives and answers from in-memory tables. Never uses the network. */
export function createFakeGateway() {
  const state = {
    preferences: [] as CreatePreferenceInput[],
    payments: new Map<string, GatewayPayment>(),
    approvedByRef: new Map<string, GatewayPayment>(),
    getPaymentCalls: [] as string[],
    findCalls: [] as string[],
    failCreate: false,
    failGet: false,
    failFind: false,
  };
  const gateway: PaymentGateway = {
    async createPreference(input) {
      state.preferences.push(input);
      if (state.failCreate) throw new PaymentGatewayError();
      const n = state.preferences.length;
      return { preferenceId: `pref-${n}`, initPoint: `https://mp.test/init/${n}` };
    },
    async getPayment(id) {
      state.getPaymentCalls.push(id);
      if (state.failGet) throw new PaymentGatewayError();
      return state.payments.get(id) ?? null;
    },
    async findApprovedPaymentByExternalReference(ref) {
      state.findCalls.push(ref);
      if (state.failFind) throw new PaymentGatewayError();
      return state.approvedByRef.get(ref) ?? null;
    },
  };
  return { gateway, state };
}

export type Shop = ReturnType<typeof setupShop>;
export type Agent = ReturnType<typeof request.agent>;

export function setupShop(extra: Pick<AppDependencies, 'rateLimits'> = {}) {
  const repositories = createMemoryRepositories({ products: SEED_PRODUCTS });
  const fake = createFakeGateway();
  const app = createApp({
    repositories,
    authRateLimitMax: 1000,
    paymentGateway: fake.gateway,
    paymentConfig: { webhookSecret: WEBHOOK_SECRET, frontendUrl: FRONTEND_URL, notificationUrl: NOTIFICATION_URL },
    ...extra,
  });
  return { app, repositories, fake };
}

let counter = 0;
export async function register(app: Shop['app'], email = `cliente${++counter}-${Date.now()}@example.com`): Promise<Agent> {
  const agent = request.agent(app);
  const res = await agent.post('/auth/register').send({ email, password: PASSWORD });
  expect(res.status).toBe(201);
  return agent;
}

export async function saveAddress(agent: Agent, address: object = ADDRESS) {
  const res = await agent.put('/profile/address').send(address);
  expect(res.status).toBe(200);
}

export async function addToCart(agent: Agent, slug: string, quantity: number) {
  const res = await agent.post('/cart/items').send({ productId: slug, quantity });
  expect(res.status).toBe(200);
}

export async function applyCoupon(agent: Agent, code = COUPON) {
  const res = await agent.post('/cart/coupon').send({ code });
  expect(res.status).toBe(200);
}

/** Registered user with an address and a cart; ready to POST /checkout. */
export async function readyCustomer(
  shop: Shop,
  lines: Array<[slug: string, quantity: number]> = [[PRODUCT_A.slug, 1]],
  options: { coupon?: boolean } = {},
): Promise<Agent> {
  const agent = await register(shop.app);
  await saveAddress(agent);
  for (const [slug, quantity] of lines) await addToCart(agent, slug, quantity);
  if (options.coupon) await applyCoupon(agent);
  return agent;
}

export interface PublicOrderBody {
  id: string;
  status: string;
  statusLabel: string;
  items: Array<Record<string, unknown>>;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  couponCode: string | null;
  currency: string;
  shippingAddress: Record<string, unknown>;
  paidAt: string | null;
  createdAt: string;
}

export async function checkout(agent: Agent) {
  return agent.post('/checkout').send({});
}

/** Checkout that must succeed; returns the public order. */
export async function checkoutOk(agent: Agent): Promise<PublicOrderBody> {
  const res = await checkout(agent);
  expect(res.status).toBe(201);
  return res.body.order as PublicOrderBody;
}

export async function getOrder(agent: Agent, id: string): Promise<PublicOrderBody> {
  const res = await agent.get(`/orders/${id}`);
  expect(res.status).toBe(200);
  return res.body.order as PublicOrderBody;
}

export async function stockOf(shop: Shop, slug: string): Promise<number> {
  const p = await shop.repositories.products.findActiveByIdOrSlug(slug);
  return p?.stock ?? -1;
}

/** x-signature value for the documented manifest. Without reqId the request-id part is omitted. */
export function signature(secret: string, dataId: string, reqId: string | undefined, ts = '1700000000') {
  const manifest = `id:${dataId.toLowerCase()};${reqId === undefined ? '' : `request-id:${reqId};`}ts:${ts};`;
  const v1 = createHmac('sha256', secret).update(manifest).digest('hex');
  return { header: `ts=${ts},v1=${v1}`, v1, ts };
}

export interface WebhookOptions {
  dataId?: string;
  /** What goes into the URL when it differs from what was signed. */
  urlDataId?: string;
  type?: string;
  secret?: string;
  reqId?: string | null;
  header?: string | null;
  body?: unknown;
}

/** Signed webhook as Mercado Pago sends it: no Origin, no cookie. */
export function sendWebhook(app: Shop['app'], options: WebhookOptions = {}) {
  const dataId = options.dataId ?? '123';
  const reqId = options.reqId === null ? undefined : (options.reqId ?? 'req-1');
  const sig = signature(options.secret ?? WEBHOOK_SECRET, dataId, reqId);
  const req = request(app).post(`/payments/webhook?data.id=${options.urlDataId ?? dataId}&type=${options.type ?? 'payment'}`);
  if (options.header !== null) req.set('x-signature', options.header ?? sig.header);
  if (reqId !== undefined) req.set('x-request-id', reqId);
  return req.send((options.body ?? {}) as object);
}

/** Registers an approved payment in the fake (amount in pesos from the order total). */
export function registerPayment(shop: Shop, order: { id: string; totalCents: number }, paymentId: string, overrides: Partial<GatewayPayment> = {}) {
  const payment: GatewayPayment = {
    id: paymentId,
    status: 'approved',
    externalReference: order.id,
    transactionAmount: order.totalCents / 100,
    currencyId: 'ARS',
    ...overrides,
  };
  shop.fake.state.payments.set(paymentId, payment);
  return payment;
}

/** Fake payment for the order plus the signed webhook that announces it. */
export async function payViaWebhook(shop: Shop, order: { id: string; totalCents: number }, paymentId = '5001') {
  registerPayment(shop, order, paymentId);
  const res = await sendWebhook(shop.app, { dataId: paymentId });
  expect(res.status).toBe(200);
  return res;
}
