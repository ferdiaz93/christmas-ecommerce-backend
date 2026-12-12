import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { getHttpEnv, type HttpEnv } from './config/env';
import { createAuthController } from './controllers/auth.controller';
import { createCartController } from './controllers/cart.controller';
import { createOrderController } from './controllers/order.controller';
import { createProfileController } from './controllers/profile.controller';
import { createProductController } from './controllers/product.controller';
import { createReviewController } from './controllers/review.controller';
import { createRequireAuth } from './middlewares/auth';
import { originCheck } from './middlewares/csrf';
import { errorHandler } from './middlewares/error-handler';
import type { AppRateLimits, RateLimitRule } from './middlewares/rate-limit';
import { notFound } from './middlewares/not-found';
import {
  createMemoryCartRepository,
  createMemoryCouponRepository,
  createMemoryOrderRepository,
  createMemoryProductRepository,
  createMemoryReviewRepository,
  createPrismaRepositories,
  type Repositories,
} from './repositories';
import { createRouter } from './routes';
import { createAuthService } from './services/auth.service';
import { createCartService } from './services/cart.service';
import { createOrderService } from './services/order.service';
import { createProfileService } from './services/profile.service';
import { createProductService } from './services/product.service';
import { createReviewService } from './services/review.service';

export interface AppDependencies {
  /** Data access. Defaults to Prisma (lazy: no DB needed until the first query). */
  repositories?: Repositories;
  /**
   * Overrides the rate limits (env RATE_LIMIT_*). A number sets only `max` and keeps the
   * window from env. Example: createApp({ rateLimits: { loginPerAccount: 2, loginPerEmail: 10, loginPerIp: 1000 } }).
   * catalogPerIp: failed responses (>= 400) to the public GET /products endpoints (default 1200 per minute).
   */
  rateLimits?: Partial<Record<keyof AppRateLimits, number | Partial<RateLimitRule>>>;
  /**
   * Legacy alias: sets `max` of loginPerAccount (failed logins per IP + email) and registerPerIp.
   * loginPerIp and loginPerEmail keep their own values. Entries in `rateLimits` take precedence.
   */
  authRateLimitMax?: number;
}

const MINUTE_MS = 60 * 1000;

function resolveRateLimits(env: HttpEnv, deps: AppDependencies): AppRateLimits {
  const legacy = deps.authRateLimitMax;
  const base: AppRateLimits = {
    loginPerAccount: {
      max: legacy ?? env.RATE_LIMIT_LOGIN_FAILED_MAX,
      windowMs: env.RATE_LIMIT_LOGIN_FAILED_WINDOW_MINUTES * MINUTE_MS,
    },
    loginPerEmail: {
      max: env.RATE_LIMIT_LOGIN_EMAIL_MAX,
      windowMs: env.RATE_LIMIT_LOGIN_EMAIL_WINDOW_MINUTES * MINUTE_MS,
    },
    loginPerIp: {
      max: env.RATE_LIMIT_LOGIN_IP_MAX,
      windowMs: env.RATE_LIMIT_LOGIN_IP_WINDOW_MINUTES * MINUTE_MS,
    },
    registerPerIp: {
      max: legacy ?? env.RATE_LIMIT_REGISTER_IP_MAX,
      windowMs: env.RATE_LIMIT_REGISTER_IP_WINDOW_MINUTES * MINUTE_MS,
    },
    catalogPerIp: {
      max: env.RATE_LIMIT_CATALOG_IP_MAX,
      windowMs: MINUTE_MS,
    },
  };
  for (const key of Object.keys(base) as (keyof AppRateLimits)[]) {
    const override = deps.rateLimits?.[key];
    if (override === undefined) continue;
    base[key] = typeof override === 'number' ? { ...base[key], max: override } : { ...base[key], ...override };
  }
  return base;
}

/**
 * Builds the Express app. In tests, use in-memory repositories (no database needed):
 *   import { createApp } from '../src/app';
 *   import { createMemoryRepositories } from '../src/repositories/memory';
 *   const app = createApp({ repositories: createMemoryRepositories() });
 * With the seed catalog preloaded:
 *   import { SEED_PRODUCTS } from '../src/data/seed-products';
 *   const app = createApp({ repositories: createMemoryRepositories({ products: SEED_PRODUCTS }) });
 */
export function createApp(deps: AppDependencies = {}): Express {
  const env = getHttpEnv();
  const repositories = deps.repositories ?? createPrismaRepositories();

  const authService = createAuthService(repositories, {
    bcryptCost: env.NODE_ENV === 'test' ? 4 : 12,
  });
  const authController = createAuthController(authService, {
    sameSite: env.COOKIE_SAMESITE,
    secure: env.COOKIE_SECURE,
  });
  const requireAuth = createRequireAuth(authService);
  // Repositories injected without a catalog (auth-only test setups) get an empty in-memory one.
  const productRepository =
    repositories.products ?? createMemoryProductRepository({ users: new Map(), sessions: new Map() });
  const productController = createProductController(createProductService(productRepository));
  const cartRepository =
    repositories.carts ??
    createMemoryCartRepository({ users: new Map(), sessions: new Map() });
  const couponRepository =
    repositories.coupons ??
    createMemoryCouponRepository({ users: new Map(), sessions: new Map() });
  const cartController = createCartController(
    createCartService(cartRepository, productRepository, couponRepository),
  );
  const orderRepository =
    repositories.orders ??
    createMemoryOrderRepository({ users: new Map(), sessions: new Map() });
  const orderController = createOrderController(
    createOrderService(orderRepository, cartRepository, productRepository, couponRepository, repositories.users),
  );
  const profileController = createProfileController(createProfileService(repositories.users));
  const reviewRepository =
    repositories.reviews ??
    createMemoryReviewRepository({ users: new Map(), sessions: new Map() });
  const reviewController = createReviewController(createReviewService(reviewRepository, productRepository));

  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY);
  app.use(helmet());
  app.use(cors({ origin: env.CORS_ORIGIN, credentials: true }));
  app.use(cookieParser());
  app.use(originCheck(env.CORS_ORIGIN));
  app.use(express.json({ limit: '100kb' }));

  app.use(
    createRouter({
      authController,
      requireAuth,
      rateLimits: resolveRateLimits(env, deps),
      productController,
      cartController,
      orderController,
      profileController,
      reviewController,
    }),
  );

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
