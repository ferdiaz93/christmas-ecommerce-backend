import { getPrisma } from '../lib/prisma';
import { createPrismaCartRepository } from './prisma/cart.repository';
import { createPrismaCouponRepository } from './prisma/coupon.repository';
import { createPrismaOrderRepository } from './prisma/order.repository';
import { createPrismaProductRepository } from './prisma/product.repository';
import { createPrismaReviewRepository } from './prisma/review.repository';
import { createPrismaShippingAddressRepository } from './prisma/shipping-address.repository';
import { createPrismaSessionRepository } from './prisma/session.repository';
import { createPrismaUserRepository } from './prisma/user.repository';
import type { Repositories } from './types';

export type * from './types';
export {
  EmailAlreadyExistsError,
  InvalidProductError,
  ProductSlugTakenError,
  ReviewAlreadyExistsError,
} from './errors';
export {
  createMemoryCartRepository,
  createMemoryCouponRepository,
  createMemoryOrderRepository,
  createMemoryProductRepository,
  createMemoryRepositories,
  createMemoryReviewRepository,
  createMemoryShippingAddressRepository,
} from './memory';

/**
 * Production repositories. The PrismaClient (and DATABASE_URL) is only resolved on the
 * first query, so creating the app does not require a database.
 */
export function createPrismaRepositories(): Required<Repositories> {
  return {
    users: createPrismaUserRepository(getPrisma),
    sessions: createPrismaSessionRepository(getPrisma),
    products: createPrismaProductRepository(getPrisma),
    carts: createPrismaCartRepository(getPrisma),
    coupons: createPrismaCouponRepository(getPrisma),
    shippingAddresses: createPrismaShippingAddressRepository(getPrisma),
    reviews: createPrismaReviewRepository(getPrisma),
    orders: createPrismaOrderRepository(getPrisma),
  };
}
