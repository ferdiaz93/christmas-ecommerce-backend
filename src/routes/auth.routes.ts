import { Router, type RequestHandler } from 'express';
import type { createAuthController } from '../controllers/auth.controller';
import { createAuthRateLimiters, type AuthRateLimits } from '../middlewares/rate-limit';

export interface AuthRouterDeps {
  controller: ReturnType<typeof createAuthController>;
  requireAuth: RequestHandler;
  rateLimits: AuthRateLimits;
}

export function createAuthRouter({ controller, requireAuth, rateLimits }: AuthRouterDeps): Router {
  const router = Router();
  const limiters = createAuthRateLimiters(rateLimits);

  router.post('/auth/register', ...limiters.register, controller.register);
  router.post('/auth/login', ...limiters.login, controller.login);
  router.post('/auth/logout', controller.logout);
  router.get('/auth/me', requireAuth, controller.me);

  return router;
}
