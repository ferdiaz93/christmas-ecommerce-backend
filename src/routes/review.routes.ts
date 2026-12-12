import { Router, type RequestHandler } from 'express';
import type { createReviewController } from '../controllers/review.controller';

export interface ReviewRouterDeps {
  controller: ReturnType<typeof createReviewController>;
  requireAuth: RequestHandler;
  /** Shared with the catalog: only failed public GETs count. */
  catalogRateLimit: RequestHandler;
  /** Successful and failed publishes, keyed by the signed-in user. */
  writeRateLimit: RequestHandler;
}

/** Public list. Publishing requires the session; the author id is never taken from the body. */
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
