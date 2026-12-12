export type Role = 'CUSTOMER' | 'ADMIN';

/** Full user row. Contains the password hash: never send it in a response or write it to a log. */
export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  role: Role;
  createdAt: Date;
  updatedAt: Date;
}

/** Safe public view of a user (what responses and `req.user` contain). */
export interface AuthUser {
  id: string;
  email: string;
  role: Role;
}

export interface SessionRecord {
  id: string;
  tokenHash: string;
  userId: string;
  expiresAt: Date;
  createdAt: Date;
}

export interface SessionWithUser extends SessionRecord {
  user: UserRecord;
}

export interface UserRepository {
  /** Exact match: callers pass the email already normalized (trim + lowercase). */
  findByEmail(email: string): Promise<UserRecord | null>;
  findById(id: string): Promise<UserRecord | null>;
  /** Always creates a CUSTOMER. Throws EmailAlreadyExistsError if the email is taken. */
  create(data: { email: string; passwordHash: string }): Promise<UserRecord>;
  /** Deletes the user and, in cascade, their sessions. No-op if it does not exist. */
  deleteById(id: string): Promise<void>;
}

export interface SessionRepository {
  create(data: { tokenHash: string; userId: string; expiresAt: Date }): Promise<SessionRecord>;
  findByTokenHash(tokenHash: string): Promise<SessionWithUser | null>;
  /** Idempotent: no error if the session does not exist. */
  deleteByTokenHash(tokenHash: string): Promise<void>;
  deleteExpiredByUserId(userId: string, now: Date): Promise<void>;
  /**
   * Keeps the `keep` most recent unexpired sessions of the user (newest by createdAt) and deletes
   * the older ones.
   */
  deleteOldestByUserId(userId: string, keep: number, now: Date): Promise<void>;
}

export interface Repositories {
  users: UserRepository;
  sessions: SessionRepository;
}
