/**
 * Loads the catalog (src/data/seed-products.ts). Idempotent: products are matched by slug and only
 * missing ones are created; existing products (and admin edits to them) are never overwritten, and
 * products deactivated from the admin panel (isActive=false) are not recreated.
 * Run with `npm run db:seed` or `npx prisma db seed`. It also runs on every Render build
 * (render.yaml), right after `prisma migrate deploy`.
 *
 * Connection: DIRECT_URL if set, otherwise DATABASE_URL. On Supabase DIRECT_URL is the session
 * pooler (port 5432), the same connection `prisma migrate deploy` has just used in the build, so the
 * seed works whenever the migrations did and needs no pgbouncer flags. Locally both URLs are equal.
 * Variables come from the environment (Render) or from .env if it exists (`--env-file-if-exists`).
 */
import { PrismaClient } from '@prisma/client';
import { SEED_COUPONS } from '../src/data/seed-coupons';
import { SEED_PRODUCTS } from '../src/data/seed-products';
import { InvalidProductError } from '../src/repositories/errors';
import { createPrismaCouponRepository } from '../src/repositories/prisma/coupon.repository';
import { createPrismaProductRepository } from '../src/repositories/prisma/product.repository';

class MissingDatabaseUrlError extends Error {
  constructor() {
    super('DIRECT_URL or DATABASE_URL is required');
    this.name = 'MissingDatabaseUrlError';
  }
}

async function main(): Promise<void> {
  const url = process.env.DIRECT_URL?.trim() || process.env.DATABASE_URL?.trim();
  if (!url) throw new MissingDatabaseUrlError();
  const prisma = new PrismaClient({ datasourceUrl: url });
  try {
    const products = createPrismaProductRepository(() => prisma);
    for (const product of SEED_PRODUCTS) await products.createIfMissing(product);
    const coupons = createPrismaCouponRepository(() => prisma);
    for (const coupon of SEED_COUPONS) await coupons.createIfMissing(coupon);
    const total = await prisma.product.count();
    console.log(`[seed] ${SEED_PRODUCTS.length} seed products ensured; ${total} products in the database`);
    console.log(`[seed] ${SEED_COUPONS.length} coupons ensured`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  // Name only: Prisma error messages can include connection details.
  const detail = err instanceof InvalidProductError ? ` field=${err.field}` : '';
  console.error(`[seed] failed: ${err instanceof Error ? err.name : 'UnknownError'}${detail}`);
  process.exit(1);
});
