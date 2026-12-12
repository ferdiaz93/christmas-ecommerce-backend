import { Router, type RequestHandler } from 'express';
import type { createOrderController } from '../controllers/order.controller';

export interface OrderRouterDeps {
  controller: ReturnType<typeof createOrderController>;
  requireAuth: RequestHandler;
}

/** A customer can list and open only their own orders. /orders/:orderId stays after /orders. */
export function createOrderRouter({ controller, requireAuth }: OrderRouterDeps): Router {
  const router = Router();

  router.get('/orders', requireAuth, controller.list);
  router.post('/orders', requireAuth, controller.place);
  router.get('/orders/:orderId', requireAuth, controller.get);

  return router;
}
