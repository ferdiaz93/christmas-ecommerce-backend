import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { getHttpEnv, type HttpEnv } from './config/env';
import { createAuthController } from './controllers/auth.controller';
import { createRequireAuth } from './middlewares/auth';
import { originCheck } from './middlewares/csrf';
import { errorHandler } from './middlewares/error-handler';
import type { AuthRateLimits, RateLimitRule } from './middlewares/rate-limit';
import { notFound } from './middlewares/not-found';
import { createPrismaRepositories, type Repositories } from './repositories';
import { createRouter } from './routes';
import { createAuthService } from './services/auth.service';

export interface AppDependencies {
  /** Data access. Defaults to Prisma (lazy: no DB needed until the first query). */
  repositories?: Repositories;
  /**
   * Overrides the auth rate limits (env RATE_LIMIT_*). A number sets only `max` and keeps the
   * window from env. Example: createApp({ rateLimits: { loginPerAccount: 2, loginPerEmail: 10, loginPerIp: 1000 } }).
   */
  rateLimits?: Partial<Record<keyof AuthRateLimits, number | Partial<RateLimitRule>>>;
  /**
   * Legacy alias: sets `max` of loginPerAccount (failed logins per IP + email) and registerPerIp.
   * loginPerIp and loginPerEmail keep their own values. Entries in `rateLimits` take precedence.
   */
  authRateLimitMax?: number;
}

const MINUTE_MS = 60 * 1000;

function resolveRateLimits(env: HttpEnv, deps: AppDependencies): AuthRateLimits {
  const legacy = deps.authRateLimitMax;
  const base: AuthRateLimits = {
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
  };
  for (const key of Object.keys(base) as (keyof AuthRateLimits)[]) {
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
    }),
  );

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
