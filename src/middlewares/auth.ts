import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { HttpError } from '../lib/http-error';
import { readSessionToken } from '../lib/session-cookie';
import type { Role } from '../repositories/types';
import type { AuthService } from '../services/auth.service';

/**
 * Requires a valid session cookie. On success sets `req.user` ({ id, email, role }; typed in
 * src/types/express.d.ts). Without a valid, unexpired session responds 401 "No autenticado".
 * Created once in createApp() and passed to routers through their dependencies.
 */
export function createRequireAuth(authService: AuthService): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    req.user = await authService.authenticate(readSessionToken(req));
    next();
  };
}

/**
 * Must be mounted after requireAuth. Role always comes from the database session, never the client.
 * 401 without user, 403 "Acceso denegado" if the role is not allowed.
 */
export function requireRole(...roles: Role[]): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) throw new HttpError(401, 'No autenticado');
    if (!roles.includes(req.user.role)) throw new HttpError(403, 'Acceso denegado');
    next();
  };
}
