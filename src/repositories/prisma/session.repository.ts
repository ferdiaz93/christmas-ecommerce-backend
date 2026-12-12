import type { PrismaClient } from '@prisma/client';
import type { SessionRepository } from '../types';

export function createPrismaSessionRepository(getClient: () => PrismaClient): SessionRepository {
  return {
    create: (data) => getClient().session.create({ data }),
    findByTokenHash: (tokenHash) =>
      getClient().session.findUnique({ where: { tokenHash }, include: { user: true } }),
    async deleteByTokenHash(tokenHash) {
      await getClient().session.deleteMany({ where: { tokenHash } });
    },
    async deleteExpiredByUserId(userId, now) {
      await getClient().session.deleteMany({ where: { userId, expiresAt: { lte: now } } });
    },
    async deleteOldestByUserId(userId, keep, now) {
      const client = getClient();
      const stale = await client.session.findMany({
        where: { userId, expiresAt: { gt: now } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: Math.max(keep, 0),
        select: { id: true },
      });
      if (stale.length === 0) return;
      await client.session.deleteMany({ where: { id: { in: stale.map((s) => s.id) } } });
    },
  };
}
