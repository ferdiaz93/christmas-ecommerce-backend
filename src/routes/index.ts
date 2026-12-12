import { Router, type RequestHandler } from 'express';
import type { createAuthController } from '../controllers/auth.controller';
import type { createCartController } from '../controllers/cart.controller';
import type { createOrderController } from '../controllers/order.controller';
import type { createProfileController } from '../controllers/profile.controller';
import type { createProductController } from '../controllers/product.controller';
import { createCatalogRateLimiter, type AppRateLimits } from '../middlewares/rate-limit';
import { createAuthRouter } from './auth.routes';
import { createCartRouter } from './cart.routes';
import { createOrderRouter } from './order.routes';
import { createProfileRouter } from './profile.routes';
import { healthRouter } from './health.routes';
import { createProductRouter } from './product.routes';

export interface RouterDeps {
  authController: ReturnType<typeof createAuthController>;
  /** Reusable middleware for protected routes; sets req.user. */
  requireAuth: RequestHandler;
  rateLimits: AppRateLimits;
  productController: ReturnType<typeof createProductController>;
  cartController: ReturnType<typeof createCartController>;
  orderController: ReturnType<typeof createOrderController>;
  profileController: ReturnType<typeof createProfileController>;
}

export function createRouter(deps: RouterDeps): Router {
  const router = Router();
  router.use(healthRouter);
  router.use(
    createAuthRouter({
      controller: deps.authController,
      requireAuth: deps.requireAuth,
      rateLimits: deps.rateLimits,
    }),
  );
  router.use(
    createProductRouter({
      controller: deps.productController,
      rateLimit: createCatalogRateLimiter(deps.rateLimits.catalogPerIp),
    }),
  );
  router.use(createCartRouter({ controller: deps.cartController, requireAuth: deps.requireAuth }));
  router.use(createOrderRouter({ controller: deps.orderController, requireAuth: deps.requireAuth }));
  router.use(createProfileRouter({ controller: deps.profileController, requireAuth: deps.requireAuth }));
  return router;
}
