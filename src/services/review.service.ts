import { HttpError } from '../lib/http-error';
import { ReviewAlreadyExistsError } from '../repositories/errors';
import type { ProductRepository, ReviewRecord, ReviewRepository } from '../repositories/types';
import { PRODUCT_NOT_FOUND } from './product.service';

export const REVIEW_ALREADY_PUBLISHED = 'Ya publicaste una reseña de este producto';

/** Newest reviews returned for one product. Keeps a public response bounded. */
const REVIEW_LIST_LIMIT = 50;

/** What public responses contain. userId stays on the row and is never sent. */
export interface PublicReview {
  id: string;
  text: string;
  createdAt: string;
}

export interface ReviewService {
  /** Reviews of an active product, newest first. Unknown or inactive products are 404. */
  list(idOrSlug: string): Promise<PublicReview[]>;
  /** Stores the signed-in customer's text. A second review of the same product is 409. */
  create(userId: string, idOrSlug: string, text: string): Promise<PublicReview>;
}

function toPublic(review: ReviewRecord): PublicReview {
  return {
    id: review.id,
    text: review.body,
    createdAt: review.createdAt.toISOString(),
  };
}

export function createReviewService(reviews: ReviewRepository, products: ProductRepository): ReviewService {
  return {
    async list(idOrSlug) {
      const product = await products.findActiveByIdOrSlug(idOrSlug);
      if (!product) throw new HttpError(404, PRODUCT_NOT_FOUND);
      const rows = await reviews.listByProductId(product.id, REVIEW_LIST_LIMIT);
      return rows.map(toPublic);
    },

    async create(userId, idOrSlug, text) {
      const product = await products.findActiveByIdOrSlug(idOrSlug);
      if (!product) throw new HttpError(404, PRODUCT_NOT_FOUND);
      try {
        const created = await reviews.create({ userId, productId: product.id, body: text });
        return toPublic(created);
      } catch (err) {
        if (err instanceof ReviewAlreadyExistsError) throw new HttpError(409, REVIEW_ALREADY_PUBLISHED);
        throw err;
      }
    },
  };
}
