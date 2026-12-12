import { z } from 'zod';

/**
 * Payment gateway used by checkout and payment confirmation. The real implementation talks to the
 * Mercado Pago REST API (Checkout Pro) with fetch; tests inject a fake through
 * createApp({ paymentGateway }) and never touch the network.
 *
 * Amounts: Mercado Pago works in pesos with decimals. Convert only here, at the edge: the rest of
 * the app uses integer cents (Math.round(amount * 100)).
 */
export interface PaymentGateway {
  /** Creates a Checkout Pro preference. Throws PaymentGatewayError on any failure. */
  createPreference(input: CreatePreferenceInput): Promise<{ preferenceId: string; initPoint: string }>;
  /** The payment, or null if Mercado Pago does not know that id (404). Throws PaymentGatewayError otherwise. */
  getPayment(paymentId: string): Promise<GatewayPayment | null>;
  /**
   * An approved payment whose external_reference equals ref exactly, or null if there is none.
   * Throws PaymentGatewayError on failure.
   */
  findApprovedPaymentByExternalReference(ref: string): Promise<GatewayPayment | null>;
}

export interface CreatePreferenceInput {
  /** Order id: used as external_reference and as X-Idempotency-Key. */
  orderId: string;
  /** Single line shown in Mercado Pago, e.g. "Pedido navideño #AB12CD34". */
  title: string;
  /** Order total in integer cents (> 0). Sent as one item, quantity 1, unit_price = totalCents / 100. */
  totalCents: number;
  /** Full https URL of POST /payments/webhook. Omitted when undefined (dev without a public URL). */
  notificationUrl: string | undefined;
  backUrls: { success: string; failure: string; pending: string };
  /** Mercado Pago only accepts auto_return with an https success URL. */
  autoReturn: boolean;
}

/** Only the fields the server needs. Never contains payer data. */
export interface GatewayPayment {
  id: string;
  status: string;
  externalReference: string | null;
  /** In pesos, with decimals, as Mercado Pago returns it. */
  transactionAmount: number;
  currencyId: string;
}

/**
 * Any gateway failure (network, timeout, non-2xx, unexpected body, missing configuration).
 * The message is fixed and generic: it never includes the token, the raw response or payer data.
 */
export class PaymentGatewayError extends Error {
  constructor() {
    super('Payment gateway request failed');
    this.name = 'PaymentGatewayError';
  }
}

/** Public message for 502 responses when the gateway fails. */
export const PAYMENT_GATEWAY_UNAVAILABLE = 'No pudimos comunicarnos con Mercado Pago, intentá de nuevo en unos minutos';

const MP_API_BASE = 'https://api.mercadopago.com';
const DEFAULT_TIMEOUT_MS = 10_000;

export interface MercadoPagoGatewayOptions {
  accessToken: string;
  /** Default 10 s. */
  timeoutMs?: number;
  /** Only for tests of this module; defaults to the global fetch. */
  fetchImpl?: typeof fetch;
}

const preferenceResponseSchema = z.object({
  id: z.string().min(1).max(200),
  init_point: z.string().min(1).max(2000),
});

const paymentSchema = z.object({
  id: z.union([z.number().int().nonnegative(), z.string().regex(/^\d{1,30}$/)]),
  status: z.string().max(50),
  external_reference: z.string().max(256).nullish(),
  transaction_amount: z.number().finite().nonnegative(),
  currency_id: z.string().max(10),
});

const searchResponseSchema = z.object({
  results: z.array(z.unknown()),
});

function toGatewayPayment(raw: unknown): GatewayPayment | null {
  const parsed = paymentSchema.safeParse(raw);
  if (!parsed.success) return null;
  const p = parsed.data;
  return {
    id: String(p.id),
    status: p.status,
    externalReference: p.external_reference ?? null,
    transactionAmount: p.transaction_amount,
    currencyId: p.currency_id,
  };
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

/** Real Mercado Pago client (REST API via fetch, no SDK). */
export function createMercadoPagoGateway(options: MercadoPagoGatewayOptions): PaymentGateway {
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  /**
   * Calls the API and returns { status, body }. Network errors, timeouts and non-JSON bodies become
   * PaymentGatewayError; error details are dropped on purpose (they may echo the token or payer data).
   */
  async function request(
    path: string,
    init: { method: 'GET' | 'POST'; body?: unknown; idempotencyKey?: string },
  ): Promise<{ status: number; body: unknown }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${options.accessToken}`,
        Accept: 'application/json',
      };
      if (init.body !== undefined) headers['Content-Type'] = 'application/json';
      if (init.idempotencyKey !== undefined) headers['X-Idempotency-Key'] = init.idempotencyKey;
      const res = await doFetch(`${MP_API_BASE}${path}`, {
        method: init.method,
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: controller.signal,
        redirect: 'error',
      });
      let body: unknown = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      return { status: res.status, body };
    } catch {
      throw new PaymentGatewayError();
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async createPreference(input) {
      if (!Number.isSafeInteger(input.totalCents) || input.totalCents <= 0) throw new PaymentGatewayError();
      const unitPrice = Number((input.totalCents / 100).toFixed(2));
      const payload: Record<string, unknown> = {
        items: [
          {
            id: input.orderId,
            title: input.title,
            quantity: 1,
            unit_price: unitPrice,
            currency_id: 'ARS',
          },
        ],
        external_reference: input.orderId,
        back_urls: input.backUrls,
      };
      if (input.autoReturn) payload.auto_return = 'approved';
      if (input.notificationUrl !== undefined) payload.notification_url = input.notificationUrl;

      const { status, body } = await request('/checkout/preferences', {
        method: 'POST',
        body: payload,
        idempotencyKey: input.orderId,
      });
      if (status < 200 || status >= 300) throw new PaymentGatewayError();
      const parsed = preferenceResponseSchema.safeParse(body);
      if (!parsed.success || !isHttpsUrl(parsed.data.init_point)) throw new PaymentGatewayError();
      return { preferenceId: parsed.data.id, initPoint: parsed.data.init_point };
    },

    async getPayment(paymentId) {
      // Payment ids are numeric; anything else cannot exist and is never interpolated into the path.
      if (!/^\d{1,30}$/.test(paymentId)) return null;
      const { status, body } = await request(`/v1/payments/${paymentId}`, { method: 'GET' });
      if (status === 404) return null;
      if (status < 200 || status >= 300) throw new PaymentGatewayError();
      const payment = toGatewayPayment(body);
      if (!payment) throw new PaymentGatewayError();
      return payment;
    },

    async findApprovedPaymentByExternalReference(ref) {
      const query = new URLSearchParams({
        external_reference: ref,
        sort: 'date_created',
        criteria: 'desc',
      });
      const { status, body } = await request(`/v1/payments/search?${query.toString()}`, { method: 'GET' });
      if (status < 200 || status >= 300) throw new PaymentGatewayError();
      const parsed = searchResponseSchema.safeParse(body);
      if (!parsed.success) throw new PaymentGatewayError();
      for (const raw of parsed.data.results) {
        const payment = toGatewayPayment(raw);
        if (payment && payment.status === 'approved' && payment.externalReference === ref) return payment;
      }
      return null;
    },
  };
}

/** Used when MP_ACCESS_TOKEN is not set (dev/test without an injected gateway): every call fails with 502. */
export function createUnconfiguredPaymentGateway(): PaymentGateway {
  const fail = async (): Promise<never> => {
    throw new PaymentGatewayError();
  };
  return {
    createPreference: fail,
    getPayment: fail,
    findApprovedPaymentByExternalReference: fail,
  };
}
