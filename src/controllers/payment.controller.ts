import type { Request, Response } from 'express';
import { HttpError } from '../lib/http-error';
import { verifyMercadoPagoSignature } from '../lib/mercadopago-signature';
import type { OrderService } from '../services/order.service';
import { respondGatewayErrors } from './order.controller';

export const INVALID_SIGNATURE = 'Firma inválida';

/** Mercado Pago payment ids are numeric. */
const PAYMENT_ID = /^\d{1,30}$/;

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** Event type: `type` (webhooks) or `topic` (legacy) from the query, else `type` from the body. */
function eventType(req: Request): string | undefined {
  const fromQuery = stringValue(req.query.type) ?? stringValue(req.query.topic);
  if (fromQuery !== undefined) return fromQuery;
  const body: unknown = req.body;
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    return stringValue((body as Record<string, unknown>).type);
  }
  return undefined;
}

export function createPaymentController(orderService: OrderService, options: { webhookSecret: string | undefined }) {
  return {
    /**
     * POST /payments/webhook (public, called by Mercado Pago). The x-signature header is verified
     * first; then the payment is read from Mercado Pago by id. The body is never trusted: it only
     * decides whether the event is a payment. Unknown events and unapproved payments get 200 so
     * Mercado Pago does not retry them.
     */
    async webhook(req: Request, res: Response): Promise<void> {
      const valid = verifyMercadoPagoSignature({
        xSignature: req.headers['x-signature'],
        xRequestId: req.headers['x-request-id'],
        dataId: req.query['data.id'],
        secret: options.webhookSecret,
      });
      if (!valid) throw new HttpError(401, INVALID_SIGNATURE);

      const dataId = stringValue(req.query['data.id'])?.trim();
      if (eventType(req) !== 'payment' || dataId === undefined || !PAYMENT_ID.test(dataId)) {
        res.status(200).json({ received: true });
        return;
      }
      await respondGatewayErrors(res, async () => {
        await orderService.handlePaymentNotification(dataId);
        res.status(200).json({ received: true });
      });
    },
  };
}
