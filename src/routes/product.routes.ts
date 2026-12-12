import { Router, type RequestHandler } from 'express';
import type { createProductController } from '../controllers/product.controller';

export interface ProductRouterDeps {
  controller: ReturnType<typeof createProductController>;
  /** Per-IP limiter shared by the public GET endpoints. */
  rateLimit: RequestHandler;
}

/** Public catalog (no login). /products/categories must stay before /products/:idOrSlug. */
export function createProductRouter({ controller, rateLimit }: ProductRouterDeps): Router {
  const router = Router();

  router.get('/products', rateLimit, controller.list);
  router.get('/products/categories', rateLimit, controller.categories);
  router.get('/products/:idOrSlug', rateLimit, controller.detail);

  return router;
}
