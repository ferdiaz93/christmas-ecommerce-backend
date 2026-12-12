import type { Request, Response } from 'express';
import { z } from 'zod';
import { HttpError } from '../lib/http-error';
import { clearSessionCookie, readSessionToken, setSessionCookie, type SessionCookieConfig } from '../lib/session-cookie';
import { parseInput } from '../lib/validation';
import { PASSWORD_MAX_BYTES, type AuthService } from '../services/auth.service';

const BODY_REQUIRED = 'El cuerpo debe ser un JSON con email y contraseña';

const emailSchema = z
  .string({ error: 'El email es obligatorio' })
  .trim()
  .toLowerCase()
  .min(1, { error: 'El email es obligatorio' })
  .max(254, { error: 'El email es demasiado largo' })
  .pipe(z.email({ error: 'El email no es válido' }));

// Unknown fields (role, isAdmin, ...) are stripped: registration always creates a CUSTOMER.
const registerSchema = z.object(
  {
    email: emailSchema,
    password: z
      .string({ error: 'La contraseña es obligatoria' })
      .min(8, { error: 'La contraseña debe tener al menos 8 caracteres' })
      .refine((p) => Buffer.byteLength(p, 'utf8') <= PASSWORD_MAX_BYTES, {
        error: 'La contraseña es demasiado larga (máximo 72 bytes)',
      }),
  },
  { error: BODY_REQUIRED },
);

const loginSchema = z.object(
  {
    email: emailSchema,
    // Lengths are not revealed here; too-long passwords just fail as invalid credentials.
    password: z
      .string({ error: 'La contraseña es obligatoria' })
      .min(1, { error: 'La contraseña es obligatoria' })
      .max(1024, { error: 'La contraseña es demasiado larga' }),
  },
  { error: BODY_REQUIRED },
);

export function createAuthController(authService: AuthService, cookieConfig: SessionCookieConfig) {
  /** Drops any session the client already had so a fresh token is always issued. */
  async function discardPreviousSession(req: Request): Promise<void> {
    await authService.logout(readSessionToken(req));
  }

  return {
    async register(req: Request, res: Response): Promise<void> {
      const { email, password } = parseInput(registerSchema, req.body);
      const result = await authService.register(email, password);
      await discardPreviousSession(req);
      setSessionCookie(res, result.token, cookieConfig);
      res.status(201).json({ user: result.user });
    },

    async login(req: Request, res: Response): Promise<void> {
      const { email, password } = parseInput(loginSchema, req.body);
      const result = await authService.login(email, password);
      await discardPreviousSession(req);
      setSessionCookie(res, result.token, cookieConfig);
      res.status(200).json({ user: result.user });
    },

    async logout(req: Request, res: Response): Promise<void> {
      await authService.logout(readSessionToken(req));
      clearSessionCookie(res, cookieConfig);
      res.status(204).end();
    },

    me(req: Request, res: Response): void {
      if (!req.user) throw new HttpError(401, 'No autenticado');
      res.status(200).json({ user: req.user });
    },
  };
}
