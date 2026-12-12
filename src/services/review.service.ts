import { HttpError } from '../lib/http-error';
import { ReviewAlreadyExistsError } from '../repositories/errors';
import type { ProductRepository, ReviewRepository, ReviewWithAuthor } from '../repositories/types';
import { PRODUCT_NOT_FOUND } from './product.service';

export const REVIEW_ALREADY_EXISTS = 'Ya publicaste una reseña para este producto';

/** What anyone can see: no userId, no email, no productId (it is in the URL). */
export interface PublicReview {
  id: string;
  body: string;
  /** Alias without personal data, see toAuthorAlias. */
  author: string;
  createdAt: Date;
}

/** Same pagination shape as the catalog (ProductPage). */
export interface ReviewPage {
  items: PublicReview[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

/** Already-validated pagination (see review.controller.ts). */
export interface ReviewListQuery {
  page: number;
  limit: number;
}

export interface ReviewService {
  /** Reviews of an active product, newest first. 404 "Producto no encontrado" otherwise. */
  listForProduct(idOrSlug: string, query: ReviewListQuery): Promise<ReviewPage>;
  /**
   * Publishes a review of an active product. userId comes from the session (req.user), never from
   * the body. 404 if the product does not exist or is inactive; 409 if the user already reviewed it.
   */
  create(idOrSlug: string, userId: string, body: string): Promise<PublicReview>;
}

/**
 * Public alias of a review's author, derived from their email without exposing it: the first
 * character of the local part followed by "***" ("fer@mail.com" -> "f***"). Counts code points,
 * so a non-BMP first character is never split. Returns "***" if the local part is empty.
 * Pure function: same input, same output, no I/O.
 */
export function toAuthorAlias(email: string): string {
  const at = email.indexOf('@');
  const local = at === -1 ? email : email.slice(0, at);
  const [first = ''] = Array.from(local);
  return `${first}***`;
}

/** Explicit fields: userId, productId and authorEmail never reach the response. */
export function toPublicReview(review: ReviewWithAuthor): PublicReview {
  return {
    id: review.id,
    body: review.body,
    author: toAuthorAlias(review.authorEmail),
    createdAt: review.createdAt,
  };
}

export function createReviewService(reviews: ReviewRepository, products: ProductRepository): ReviewService {
  async function requireActiveProductId(idOrSlug: string): Promise<string> {
    const product = await products.findActiveByIdOrSlug(idOrSlug);
    if (!product) throw new HttpError(404, PRODUCT_NOT_FOUND);
    return product.id;
  }

  return {
    async listForProduct(idOrSlug, query) {
      const productId = await requireActiveProductId(idOrSlug);
      const { items, total } = await reviews.listByProduct(productId, {
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      });
      return {
        items: items.map(toPublicReview),
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      };
    },

    async create(idOrSlug, userId, body) {
      const productId = await requireActiveProductId(idOrSlug);
      try {
        return toPublicReview(await reviews.create({ productId, userId, body }));
      } catch (err) {
        if (err instanceof ReviewAlreadyExistsError) throw new HttpError(409, REVIEW_ALREADY_EXISTS);
        throw err;
      }
    },
  };
}
