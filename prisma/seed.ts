/**
 * Loads the catalog (src/data/seed-products.ts). Idempotent: products are matched by slug and only
 * missing ones are created; existing products (and admin edits to them) are never overwritten.
 * Run with `npm run db:seed` or `npx prisma db seed`. Needs DATABASE_URL.
 */
import { PrismaClient } from '@prisma/client';
import { SEED_PRODUCTS } from '../src/data/seed-products';
import { InvalidProductError } from '../src/repositories/errors';
import { createPrismaProductRepository } from '../src/repositories/prisma/product.repository';

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    const products = createPrismaProductRepository(() => prisma);
    for (const product of SEED_PRODUCTS) await products.createIfMissing(product);
    const total = await prisma.product.count();
    console.log(`[seed] ${SEED_PRODUCTS.length} seed products ensured; ${total} products in the database`);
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
