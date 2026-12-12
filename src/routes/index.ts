import { Router, type RequestHandler } from 'express';
import type { createAuthController } from '../controllers/auth.controller';
import type { AuthRateLimits } from '../middlewares/rate-limit';
import { createAuthRouter } from './auth.routes';
import { healthRouter } from './health.routes';

export interface RouterDeps {
  authController: ReturnType<typeof createAuthController>;
  /** Reusable middleware for protected routes; sets req.user. */
  requireAuth: RequestHandler;
  rateLimits: AuthRateLimits;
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
  return router;
}
