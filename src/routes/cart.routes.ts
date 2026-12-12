import { Router, type RequestHandler } from 'express';
import type { createCartController } from '../controllers/cart.controller';

export interface CartRouterDeps {
  controller: ReturnType<typeof createCartController>;
  requireAuth: RequestHandler;
}

/** The customer's own cart. Every route requires a session and ignores prices sent by the client. */
export function createCartRouter({ controller, requireAuth }: CartRouterDeps): Router {
  const router = Router();

  router.get('/cart', requireAuth, controller.get);
  router.post('/cart/items', requireAuth, controller.add);
  router.patch('/cart/items/:itemId', requireAuth, controller.update);
  router.delete('/cart/items/:itemId', requireAuth, controller.remove);
  router.post('/cart/coupon', requireAuth, controller.applyCoupon);

  return router;
}
