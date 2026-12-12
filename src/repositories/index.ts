import { getPrisma } from '../lib/prisma';
import { createPrismaSessionRepository } from './prisma/session.repository';
import { createPrismaUserRepository } from './prisma/user.repository';
import type { Repositories } from './types';

export type * from './types';
export { EmailAlreadyExistsError } from './errors';
export { createMemoryRepositories } from './memory';

/**
 * Production repositories. The PrismaClient (and DATABASE_URL) is only resolved on the
 * first query, so creating the app does not require a database.
 */
export function createPrismaRepositories(): Repositories {
  return {
    users: createPrismaUserRepository(getPrisma),
    sessions: createPrismaSessionRepository(getPrisma),
  };
}
