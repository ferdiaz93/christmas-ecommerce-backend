import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { HttpError } from '../lib/http-error';
import { EmailAlreadyExistsError } from '../repositories/errors';
import type { AuthUser, Repositories, UserRecord } from '../repositories/types';

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const PASSWORD_MAX_BYTES = 72; // bcrypt ignores anything past 72 bytes
/** Active sessions kept per user; creating one more deletes the oldest. */
export const MAX_ACTIVE_SESSIONS_PER_USER = 10;

const INVALID_CREDENTIALS = 'Email o contraseña incorrectos';
const NOT_AUTHENTICATED = 'No autenticado';
const EMAIL_TAKEN = 'Ya existe una cuenta con ese email';

// 32 random bytes encoded as base64url are always 43 chars from this alphabet.
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

export interface AuthServiceOptions {
  bcryptCost: number;
  now?: () => Date;
  /** Defaults to MAX_ACTIVE_SESSIONS_PER_USER. */
  maxSessionsPerUser?: number;
}

export interface AuthResult {
  user: AuthUser;
  /** Raw session token for the cookie. Only its SHA-256 hash is stored. */
  token: string;
  expiresAt: Date;
}

export interface AuthService {
  register(email: string, password: string): Promise<AuthResult>;
  login(email: string, password: string): Promise<AuthResult>;
  logout(token: string | undefined): Promise<void>;
  /** Returns the session's user, or throws 401 if the token is missing, unknown or expired. */
  authenticate(token: string | undefined): Promise<AuthUser>;
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Emails are stored and looked up trimmed and lowercased. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function toAuthUser(user: UserRecord): AuthUser {
  return { id: user.id, email: user.email, role: user.role };
}

export function createAuthService(repos: Repositories, options: AuthServiceOptions): AuthService {
  const now = options.now ?? (() => new Date());
  const maxSessions = options.maxSessionsPerUser ?? MAX_ACTIVE_SESSIONS_PER_USER;

  // Hash compared when the email does not exist, so both failure paths take similar time.
  // Computed eagerly; a failed computation is dropped so the next login retries it.
  let dummyHash: Promise<string> | undefined;
  const computeDummyHash = (): Promise<string> => {
    const pending = bcrypt.hash(randomBytes(16).toString('hex'), options.bcryptCost);
    // Handled here so an early failure is never an unhandled rejection; callers still see it.
    pending.catch(() => {
      if (dummyHash === pending) dummyHash = undefined;
    });
    return pending;
  };
  const getDummyHash = (): Promise<string> => (dummyHash ??= computeDummyHash());
  dummyHash = computeDummyHash();

  async function startSession(user: UserRecord): Promise<AuthResult> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(now().getTime() + SESSION_TTL_MS);
    await repos.sessions.create({ tokenHash: hashToken(token), userId: user.id, expiresAt });
    await repos.sessions.deleteOldestByUserId(user.id, maxSessions, now());
    return { user: toAuthUser(user), token, expiresAt };
  }

  return {
    async register(rawEmail, password) {
      const email = normalizeEmail(rawEmail);
      const passwordHash = await bcrypt.hash(password, options.bcryptCost);
      let user: UserRecord;
      try {
        user = await repos.users.create({ email, passwordHash });
      } catch (err) {
        if (err instanceof EmailAlreadyExistsError) throw new HttpError(409, EMAIL_TAKEN);
        throw err;
      }
      return startSession(user);
    },

    async login(rawEmail, password) {
      const user = await repos.users.findByEmail(normalizeEmail(rawEmail));
      const tooLong = Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES;
      const hash = user && !tooLong ? user.passwordHash : await getDummyHash();
      const matches = await bcrypt.compare(password, hash);
      if (!user || tooLong || !matches) throw new HttpError(401, INVALID_CREDENTIALS);

      await repos.sessions.deleteExpiredByUserId(user.id, now());
      return startSession(user);
    },

    async logout(token) {
      if (!token || !TOKEN_FORMAT.test(token)) return;
      await repos.sessions.deleteByTokenHash(hashToken(token));
    },

    async authenticate(token) {
      if (!token || !TOKEN_FORMAT.test(token)) throw new HttpError(401, NOT_AUTHENTICATED);
      const tokenHash = hashToken(token);
      const session = await repos.sessions.findByTokenHash(tokenHash);
      if (!session) throw new HttpError(401, NOT_AUTHENTICATED);
      if (session.expiresAt.getTime() <= now().getTime()) {
        await repos.sessions.deleteByTokenHash(tokenHash);
        throw new HttpError(401, NOT_AUTHENTICATED);
      }
      return toAuthUser(session.user);
    },
  };
}
