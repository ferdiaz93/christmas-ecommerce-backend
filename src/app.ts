import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { getHttpEnv, getPaymentEnv, type HttpEnv } from './config/env';
import { createAuthController } from './controllers/auth.controller';
import { createCartController } from './controllers/cart.controller';
import { createOrderController } from './controllers/order.controller';
import { createPaymentController } from './controllers/payment.controller';
import { createProductController } from './controllers/product.controller';
import { createProfileController } from './controllers/profile.controller';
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
  createMemoryShippingAddressRepository,
  createPrismaRepositories,
  type Repositories,
} from './repositories';
import { createRouter } from './routes';
import { createAuthService } from './services/auth.service';
import { createCartService } from './services/cart.service';
import { createOrderService } from './services/order.service';
import {
  createMercadoPagoGateway,
  createUnconfiguredPaymentGateway,
  type PaymentGateway,
} from './services/payment-gateway';
import { createProductService } from './services/product.service';
import { createProfileService } from './services/profile.service';
import { createReviewService } from './services/review.service';

export interface AppDependencies {
  /** Data access. Defaults to Prisma (lazy: no DB needed until the first query). */
  repositories?: Repositories;
  /**
   * Overrides the rate limits (env RATE_LIMIT_*). A number sets only `max` and keeps the
   * window from env. Example: createApp({ rateLimits: { loginPerAccount: 2, loginPerEmail: 10, loginPerIp: 1000 } }).
   * catalogPerIp: failed responses (>= 400) to the public GET /products endpoints (default 1200 per minute).
   * reviewWritePerUser: POST /products/:idOrSlug/reviews per session user (default 10 per 10 minutes).
   * checkoutPerUser: POST /checkout per session user, every response counts (default 10 per 10 minutes).
   * paymentRefreshPerUser: POST /orders/:id/refresh-payment per session user, every response counts
   *   (default 20 per 10 minutes).
   * webhookPerIp: failed responses (>= 400) to POST /payments/webhook per IP (default 100 per 15 minutes).
   */
  rateLimits?: Partial<Record<keyof AppRateLimits, number | Partial<RateLimitRule>>>;
  /**
   * Legacy alias: sets `max` of loginPerAccount (failed logins per IP + email) and registerPerIp.
   * loginPerIp and loginPerEmail keep their own values. Entries in `rateLimits` take precedence.
   */
  authRateLimitMax?: number;
  /**
   * Payment gateway. Defaults to the real Mercado Pago client when MP_ACCESS_TOKEN is set, otherwise
   * to one that always fails (checkout answers 502). Tests inject a fake and never touch the network:
   *   const paymentGateway: PaymentGateway = {
   *     createPreference: async () => ({ preferenceId: 'pref-1', initPoint: 'https://mp.test/init' }),
   *     getPayment: async (id) => ({ id, status: 'approved', externalReference: orderId,
   *       transactionAmount: 123.45, currencyId: 'ARS' }),
   *     findApprovedPaymentByExternalReference: async () => null,
   *   };
   *   const app = createApp({ repositories, paymentGateway });
   */
  paymentGateway?: PaymentGateway;
  /**
   * Overrides the payment settings read from env (MP_WEBHOOK_SECRET, MP_NOTIFICATION_URL,
   * FRONTEND_URL). Example: createApp({ paymentConfig: { webhookSecret: 'test-secret' } }).
   */
  paymentConfig?: { webhookSecret?: string; notificationUrl?: string; frontendUrl?: string };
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
    reviewWritePerUser: {
      max: env.RATE_LIMIT_REVIEW_WRITE_MAX,
      windowMs: env.RATE_LIMIT_REVIEW_WRITE_WINDOW_MINUTES * MINUTE_MS,
    },
    checkoutPerUser: {
      max: env.RATE_LIMIT_CHECKOUT_MAX,
      windowMs: env.RATE_LIMIT_CHECKOUT_WINDOW_MINUTES * MINUTE_MS,
    },
    paymentRefreshPerUser: {
      max: env.RATE_LIMIT_PAYMENT_REFRESH_MAX,
      windowMs: env.RATE_LIMIT_PAYMENT_REFRESH_WINDOW_MINUTES * MINUTE_MS,
    },
    webhookPerIp: {
      max: env.RATE_LIMIT_WEBHOOK_IP_MAX,
      windowMs: env.RATE_LIMIT_WEBHOOK_IP_WINDOW_MINUTES * MINUTE_MS,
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
  const cartService = createCartService(cartRepository, productRepository, couponRepository);
  const cartController = createCartController(cartService);
  const shippingAddressRepository =
    repositories.shippingAddresses ??
    createMemoryShippingAddressRepository({ users: new Map(), sessions: new Map() });
  const profileController = createProfileController(createProfileService(shippingAddressRepository));
  const reviewRepository =
    repositories.reviews ?? createMemoryReviewRepository({ users: new Map(), sessions: new Map() });
  const reviewController = createReviewController(createReviewService(reviewRepository, productRepository));

  // Payments: in production getPaymentEnv() requires every MP_* variable (server.ts already failed fast).
  const paymentEnv = getPaymentEnv();
  const paymentGateway =
    deps.paymentGateway ??
    (paymentEnv.MP_ACCESS_TOKEN
      ? createMercadoPagoGateway({ accessToken: paymentEnv.MP_ACCESS_TOKEN })
      : createUnconfiguredPaymentGateway());
  const orderRepository =
    repositories.orders ?? createMemoryOrderRepository({ users: new Map(), sessions: new Map() });
  const orderService = createOrderService({
    orders: orderRepository,
    addresses: shippingAddressRepository,
    cartService,
    gateway: paymentGateway,
    config: {
      frontendUrl: deps.paymentConfig?.frontendUrl ?? paymentEnv.FRONTEND_URL,
      notificationUrl: deps.paymentConfig?.notificationUrl ?? paymentEnv.MP_NOTIFICATION_URL,
    },
  });
  const orderController = createOrderController(orderService);
  const paymentController = createPaymentController(orderService, {
    webhookSecret: deps.paymentConfig?.webhookSecret ?? paymentEnv.MP_WEBHOOK_SECRET,
  });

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
      profileController,
      reviewController,
      orderController,
      paymentController,
    }),
  );

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
