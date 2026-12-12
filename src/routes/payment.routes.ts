import { Router, type RequestHandler } from 'express';
import type { createPaymentController } from '../controllers/payment.controller';

export interface PaymentRouterDeps {
  controller: ReturnType<typeof createPaymentController>;
  /** Per-IP limiter that only counts failed responses (bad signatures, gateway errors). */
  rateLimit: RequestHandler;
}

/** Server-to-server notifications from Mercado Pago. No session: authenticity comes from x-signature. */
export function createPaymentRouter({ controller, rateLimit }: PaymentRouterDeps): Router {
  const router = Router();

  router.post('/payments/webhook', rateLimit, controller.webhook);

  return router;
}
