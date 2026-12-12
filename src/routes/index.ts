import { Router, type RequestHandler } from 'express';
import type { createAuthController } from '../controllers/auth.controller';
import type { createCartController } from '../controllers/cart.controller';
import type { createOrderController } from '../controllers/order.controller';
import type { createProfileController } from '../controllers/profile.controller';
import type { createProductController } from '../controllers/product.controller';
import type { createReviewController } from '../controllers/review.controller';
import { createCatalogRateLimiter, createReviewRateLimiter, type AppRateLimits } from '../middlewares/rate-limit';
import { createAuthRouter } from './auth.routes';
import { createCartRouter } from './cart.routes';
import { createOrderRouter } from './order.routes';
import { createProfileRouter } from './profile.routes';
import { healthRouter } from './health.routes';
import { createProductRouter } from './product.routes';
import { createReviewRouter } from './review.routes';

export interface RouterDeps {
  authController: ReturnType<typeof createAuthController>;
  /** Reusable middleware for protected routes; sets req.user. */
  requireAuth: RequestHandler;
  rateLimits: AppRateLimits;
  productController: ReturnType<typeof createProductController>;
  cartController: ReturnType<typeof createCartController>;
  orderController: ReturnType<typeof createOrderController>;
  profileController: ReturnType<typeof createProfileController>;
  reviewController: ReturnType<typeof createReviewController>;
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
  const catalogRateLimit = createCatalogRateLimiter(deps.rateLimits.catalogPerIp);
  router.use(
    createProductRouter({
      controller: deps.productController,
      rateLimit: catalogRateLimit,
    }),
  );
  router.use(
    createReviewRouter({
      controller: deps.reviewController,
      requireAuth: deps.requireAuth,
      catalogRateLimit,
      writeRateLimit: createReviewRateLimiter(),
    }),
  );
  router.use(createCartRouter({ controller: deps.cartController, requireAuth: deps.requireAuth }));
  router.use(createOrderRouter({ controller: deps.orderController, requireAuth: deps.requireAuth }));
  router.use(createProfileRouter({ controller: deps.profileController, requireAuth: deps.requireAuth }));
  return router;
}
