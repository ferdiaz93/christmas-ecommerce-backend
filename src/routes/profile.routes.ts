import { Router, type RequestHandler } from 'express';
import type { createProfileController } from '../controllers/profile.controller';

export interface ProfileRouterDeps {
  controller: ReturnType<typeof createProfileController>;
  requireAuth: RequestHandler;
}

/** The signed-in customer's profile. There is no id in the path, so one customer cannot edit another. */
export function createProfileRouter({ controller, requireAuth }: ProfileRouterDeps): Router {
  const router = Router();

  router.get('/profile', requireAuth, controller.get);
  router.put('/profile/address', requireAuth, controller.updateAddress);

  return router;
}
