import { Router, type RequestHandler } from 'express';
import type { createReviewController } from '../controllers/review.controller';

export interface ReviewRouterDeps {
  controller: ReturnType<typeof createReviewController>;
  requireAuth: RequestHandler;
  /** Per-IP limiter shared with the public catalog GET endpoints. */
  catalogRateLimit: RequestHandler;
  /** Limiter for publishing reviews, keyed by the session user. Runs after requireAuth. */
  writeRateLimit: RequestHandler;
}

/**
 * Product reviews, under the catalog prefix. Anyone can read them; publishing requires a session
 * (the author always comes from req.user, never from the body).
 */
export function createReviewRouter({
  controller,
  requireAuth,
  catalogRateLimit,
  writeRateLimit,
}: ReviewRouterDeps): Router {
  const router = Router();

  router.get('/products/:idOrSlug/reviews', catalogRateLimit, controller.list);
  router.post('/products/:idOrSlug/reviews', requireAuth, writeRateLimit, controller.create);

  return router;
}
