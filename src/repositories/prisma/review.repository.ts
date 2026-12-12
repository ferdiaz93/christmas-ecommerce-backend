import { Prisma, type PrismaClient } from '@prisma/client';
import { ReviewAlreadyExistsError } from '../errors';
import type { ReviewRecord, ReviewRepository } from '../types';

function toReview(review: {
  id: string;
  userId: string;
  productId: string;
  body: string;
  createdAt: Date;
}): ReviewRecord {
  return {
    id: review.id,
    userId: review.userId,
    productId: review.productId,
    body: review.body,
    createdAt: review.createdAt,
  };
}

export function createPrismaReviewRepository(getClient: () => PrismaClient): ReviewRepository {
  return {
    async listByProductId(productId, limit) {
      const reviews = await getClient().review.findMany({
        where: { productId },
        orderBy: { createdAt: 'desc' },
        take: limit,
      });
      return reviews.map(toReview);
    },

    async create({ userId, productId, body }) {
      try {
        const review = await getClient().review.create({
          data: { userId, productId, body },
        });
        return toReview(review);
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          throw new ReviewAlreadyExistsError();
        }
        throw err;
      }
    },
  };
}
