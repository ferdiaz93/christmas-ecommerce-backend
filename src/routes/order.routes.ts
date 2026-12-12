import { Router, type RequestHandler } from 'express';
import type { createOrderController } from '../controllers/order.controller';

export interface OrderRouterDeps {
  controller: ReturnType<typeof createOrderController>;
  requireAuth: RequestHandler;
  /** POST /checkout limiter, keyed by the session user. Runs after requireAuth. */
  checkoutRateLimit: RequestHandler;
  /** POST /orders/:id/refresh-payment limiter, keyed by the session user. Runs after requireAuth. */
  refreshRateLimit: RequestHandler;
}

/**
 * Orders carry personal data (shipping address): never store them in browser or proxy caches.
 * Applied per route (not with router.use) because this router is mounted without a path prefix.
 */
const noStore: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
};

/**
 * Checkout and the customer's own orders. The user always comes from the session; another user's
 * order answers 404, never 403, so its existence is not confirmed.
 */
export function createOrderRouter({ controller, requireAuth, checkoutRateLimit, refreshRateLimit }: OrderRouterDeps): Router {
  const router = Router();

  router.post('/checkout', noStore, requireAuth, checkoutRateLimit, controller.checkout);
  router.get('/orders', noStore, requireAuth, controller.list);
  router.get('/orders/:id', noStore, requireAuth, controller.detail);
  router.post('/orders/:id/refresh-payment', noStore, requireAuth, refreshRateLimit, controller.refreshPayment);

  return router;
}
