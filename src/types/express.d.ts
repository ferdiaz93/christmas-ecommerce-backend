import type { AuthUser } from '../repositories/types';

// Authenticated user attached by the `requireAuth` middleware (src/middlewares/auth.ts).
// Only routes mounted after `requireAuth` can rely on `req.user` being defined.
declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export {};
