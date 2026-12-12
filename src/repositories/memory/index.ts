import { randomUUID } from 'node:crypto';
import { EmailAlreadyExistsError } from '../errors';
import type {
  Repositories,
  SessionRecord,
  SessionRepository,
  UserRecord,
  UserRepository,
} from '../types';

/**
 * In-memory repositories with the same rules as the Prisma ones (unique email, unique tokenHash,
 * session cascade on user delete). Each call returns an isolated store.
 *
 * Usage in tests:
 *   import { createApp } from '../src/app';
 *   import { createMemoryRepositories } from '../src/repositories/memory';
 *   const app = createApp({ repositories: createMemoryRepositories() });
 */
export interface MemoryStore {
  users: Map<string, UserRecord>;
  sessions: Map<string, SessionRecord>;
}

const copy = <T extends object>(v: T): T => ({ ...v });

export function createMemoryUserRepository(store: MemoryStore): UserRepository {
  return {
    async findByEmail(email) {
      for (const u of store.users.values()) if (u.email === email) return copy(u);
      return null;
    },
    async findById(id) {
      const u = store.users.get(id);
      return u ? copy(u) : null;
    },
    async create({ email, passwordHash }) {
      for (const u of store.users.values()) if (u.email === email) throw new EmailAlreadyExistsError();
      const now = new Date();
      const user: UserRecord = {
        id: randomUUID(),
        email,
        passwordHash,
        role: 'CUSTOMER',
        createdAt: now,
        updatedAt: now,
      };
      store.users.set(user.id, user);
      return copy(user);
    },
    async deleteById(id) {
      store.users.delete(id);
      for (const [sid, s] of store.sessions) if (s.userId === id) store.sessions.delete(sid);
    },
  };
}

export function createMemorySessionRepository(store: MemoryStore): SessionRepository {
  return {
    async create({ tokenHash, userId, expiresAt }) {
      if (!store.users.has(userId)) throw new Error('Foreign key violation: user does not exist');
      for (const s of store.sessions.values()) {
        if (s.tokenHash === tokenHash) throw new Error('Unique constraint violation: tokenHash');
      }
      const session: SessionRecord = { id: randomUUID(), tokenHash, userId, expiresAt, createdAt: new Date() };
      store.sessions.set(session.id, session);
      return copy(session);
    },
    async findByTokenHash(tokenHash) {
      for (const s of store.sessions.values()) {
        if (s.tokenHash !== tokenHash) continue;
        const user = store.users.get(s.userId);
        return user ? { ...copy(s), user: copy(user) } : null;
      }
      return null;
    },
    async deleteByTokenHash(tokenHash) {
      for (const [sid, s] of store.sessions) if (s.tokenHash === tokenHash) store.sessions.delete(sid);
    },
    async deleteExpiredByUserId(userId, now) {
      for (const [sid, s] of store.sessions) {
        if (s.userId === userId && s.expiresAt.getTime() <= now.getTime()) store.sessions.delete(sid);
      }
    },
    async deleteOldestByUserId(userId, keep, now) {
      // Newest first; reversing insertion order breaks createdAt ties in favor of the latest one.
      const active = [...store.sessions.values()]
        .filter((s) => s.userId === userId && s.expiresAt.getTime() > now.getTime())
        .reverse()
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      for (const s of active.slice(Math.max(keep, 0))) store.sessions.delete(s.id);
    },
  };
}

export function createMemoryRepositories(): Repositories {
  const store: MemoryStore = { users: new Map(), sessions: new Map() };
  return {
    users: createMemoryUserRepository(store),
    sessions: createMemorySessionRepository(store),
  };
}
