import type { Request, Response } from 'express';
import { z } from 'zod';
import { HttpError } from '../lib/http-error';
import { parseInput } from '../lib/validation';
import { PRODUCT_QUERY_LIMITS } from './product.controller';
import { ORDER_NOT_FOUND, type OrderService } from '../services/order.service';
import { PAYMENT_GATEWAY_UNAVAILABLE, PaymentGatewayError } from '../services/payment-gateway';

export const EMPTY_BODY_REQUIRED = 'Esta solicitud no acepta datos en el cuerpo';

/** Digits only (no sign, decimals, exponent or spaces), then range-checked. Same as the catalog. */
const intParam = (message: string, min: number, max: number) =>
  z
    .string({ error: message })
    .regex(/^\d{1,10}$/, { error: message })
    .transform(Number)
    .refine((n) => n >= min && n <= max, { error: message });

/** Same params, limits and messages as the catalog listing and the reviews. */
const listQuerySchema = z.object({
  page: intParam(
    `La página debe ser un número entero entre 1 y ${PRODUCT_QUERY_LIMITS.pageMax}`,
    1,
    PRODUCT_QUERY_LIMITS.pageMax,
  ).default(1),
  limit: intParam(
    `El límite debe ser un número entero entre 1 y ${PRODUCT_QUERY_LIMITS.limitMax}`,
    1,
    PRODUCT_QUERY_LIMITS.limitMax,
  ).default(PRODUCT_QUERY_LIMITS.limitDefault),
});

const QUERY_KEYS = ['page', 'limit'] as const;

/** Like the catalog: a repeated param is a 400, an empty value counts as absent, unknown params are ignored. */
function pickListQuery(query: Request['query']): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  for (const key of QUERY_KEYS) {
    const value: unknown = query[key];
    if (Array.isArray(value)) throw new HttpError(400, `El parámetro ${key} no puede repetirse`);
    if (value === undefined || value === '') continue;
    picked[key] = value;
  }
  return picked;
}

/** cuid (Prisma) or UUID (in-memory). Malformed ids cannot exist: 404 without querying. */
const ORDER_ID = /^[a-z0-9-]{1,100}$/;

function orderIdParam(req: Request): string {
  const id: unknown = req.params.id;
  if (typeof id !== 'string' || !ORDER_ID.test(id)) throw new HttpError(404, ORDER_NOT_FOUND);
  return id;
}

/**
 * Checkout and refresh-payment take nothing from the client: prices, totals, coupon, user and
 * payment status all come from the server. No body or an empty JSON object only.
 */
function requireEmptyBody(req: Request): void {
  const body: unknown = req.body;
  if (body === undefined || body === null) return;
  if (typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === 0) return;
  throw new HttpError(400, EMPTY_BODY_REQUIRED);
}

function requireUser(req: Request) {
  if (!req.user) throw new HttpError(401, 'No autenticado');
  return req.user;
}

/**
 * Gateway failures are answered here with 502 and a generic message (the error handler turns every
 * non-4xx error into a 500). Nothing from the gateway response reaches the client or the log.
 */
export async function respondGatewayErrors(res: Response, action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (err) {
    if (err instanceof PaymentGatewayError) {
      console.warn('[payments] Mercado Pago request failed');
      res.status(502).json({ error: PAYMENT_GATEWAY_UNAVAILABLE });
      return;
    }
    throw err;
  }
}

export function createOrderController(orderService: OrderService) {
  return {
    async checkout(req: Request, res: Response): Promise<void> {
      const user = requireUser(req);
      requireEmptyBody(req);
      await respondGatewayErrors(res, async () => {
        const result = await orderService.checkout(user.id);
        res.status(201).json(result);
      });
    },

    async list(req: Request, res: Response): Promise<void> {
      const user = requireUser(req);
      const query = parseInput(listQuerySchema, pickListQuery(req.query));
      res.status(200).json(await orderService.listForUser(user.id, query));
    },

    async detail(req: Request, res: Response): Promise<void> {
      const user = requireUser(req);
      const order = await orderService.getForUser(user.id, orderIdParam(req));
      res.status(200).json({ order });
    },

    async refreshPayment(req: Request, res: Response): Promise<void> {
      const user = requireUser(req);
      const orderId = orderIdParam(req);
      requireEmptyBody(req);
      await respondGatewayErrors(res, async () => {
        const order = await orderService.refreshPayment(user.id, orderId);
        res.status(200).json({ order });
      });
    },
  };
}
