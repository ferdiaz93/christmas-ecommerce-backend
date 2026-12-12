import { Router } from 'express';
import type { createProductController } from '../controllers/product.controller';

export interface ProductRouterDeps {
  controller: ReturnType<typeof createProductController>;
}

/** Public catalog (no login). /products/categories must stay before /products/:idOrSlug. */
export function createProductRouter({ controller }: ProductRouterDeps): Router {
  const router = Router();

  router.get('/products', controller.list);
  router.get('/products/categories', controller.categories);
  router.get('/products/:idOrSlug', controller.detail);

  return router;
}
