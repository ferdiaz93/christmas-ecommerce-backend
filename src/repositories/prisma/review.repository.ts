import { Prisma, type PrismaClient } from '@prisma/client';
import { ReviewAlreadyExistsError } from '../errors';
import type { ReviewRepository, ReviewWithAuthor } from '../types';

/** Only the author's email is joined (for the public alias): never the password hash or the role. */
const reviewSelect = {
  id: true,
  productId: true,
  userId: true,
  body: true,
  createdAt: true,
  updatedAt: true,
  user: { select: { email: true } },
} satisfies Prisma.ReviewSelect;

type ReviewRow = Prisma.ReviewGetPayload<{ select: typeof reviewSelect }>;

function toReview(row: ReviewRow): ReviewWithAuthor {
  return {
    id: row.id,
    productId: row.productId,
    userId: row.userId,
    body: row.body,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    authorEmail: row.user.email,
  };
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

export function createPrismaReviewRepository(getClient: () => PrismaClient): ReviewRepository {
  return {
    async listByProduct(productId, { skip, take }) {
      const client = getClient();
      const where = { productId };
      const [rows, total] = await Promise.all([
        client.review.findMany({
          where,
          select: reviewSelect,
          // id breaks ties so pages are stable when two reviews share createdAt.
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip,
          take,
        }),
        client.review.count({ where }),
      ]);
      return { items: rows.map(toReview), total };
    },

    async create({ productId, userId, body }) {
      try {
        const row = await getClient().review.create({
          data: { productId, userId, body },
          select: reviewSelect,
        });
        return toReview(row);
      } catch (err) {
        // @@unique([productId, userId]): the user already reviewed this product (also under a race).
        if (isUniqueViolation(err)) throw new ReviewAlreadyExistsError();
        throw err;
      }
    },
  };
}
