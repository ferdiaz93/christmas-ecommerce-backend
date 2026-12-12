import { Router, type RequestHandler } from 'express';
import type { createProfileController } from '../controllers/profile.controller';

export interface ProfileRouterDeps {
  controller: ReturnType<typeof createProfileController>;
  requireAuth: RequestHandler;
}

/**
 * Profile responses carry personal data: never store them in browser or proxy caches.
 * Applied per route (not with router.use) because this router is mounted without a path prefix.
 */
const noStore: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
};

/** The customer's own profile. The user always comes from the session, never from the URL or body. */
export function createProfileRouter({ controller, requireAuth }: ProfileRouterDeps): Router {
  const router = Router();

  router.get('/profile', noStore, requireAuth, controller.get);
  router.put('/profile/address', noStore, requireAuth, controller.saveAddress);

  return router;
}
