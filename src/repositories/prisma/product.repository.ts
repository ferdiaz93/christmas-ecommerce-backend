import { Prisma, type PrismaClient } from '@prisma/client';
import { validateProductInput, validateProductPatch } from '../../lib/product-input';
import { buildProductSearchText, toSearchTerm } from '../../lib/search-text';
import type { ProductListFilters, ProductRepository, ProductSort } from '../types';

const ORDER_BY: Record<ProductSort, Prisma.ProductOrderByWithRelationInput[]> = {
  newest: [{ createdAt: 'desc' }, { id: 'asc' }],
  price_asc: [{ priceCents: 'asc' }, { id: 'asc' }],
  price_desc: [{ priceCents: 'desc' }, { id: 'asc' }],
  name_asc: [{ name: 'asc' }, { id: 'asc' }],
};

/** searchText is internal (search only): never selected, so it cannot leak into a response. */
const OMIT = { searchText: true } as const;

/**
 * Query builder only: `contains` is sent as a bound parameter. The term comes from toSearchTerm:
 * normalized like searchText (lowercase, no diacritics) and without %, _ and backslash, so no LIKE
 * wildcard reaches the query even if Prisma's escaping changed. An empty term is handled by the caller.
 */
function buildWhere(f: ProductListFilters, term: string | undefined): Prisma.ProductWhereInput {
  const where: Prisma.ProductWhereInput = { isActive: true };
  if (term !== undefined) where.searchText = { contains: term };
  if (f.category !== undefined) where.category = f.category;
  if (f.minPriceCents !== undefined || f.maxPriceCents !== undefined) {
    where.priceCents = {
      ...(f.minPriceCents !== undefined && { gte: f.minPriceCents }),
      ...(f.maxPriceCents !== undefined && { lte: f.maxPriceCents }),
    };
  }
  if (f.inStock === true) where.stock = { gt: 0 };
  return where;
}

/**
 * The only stock write outside update(): a single conditional UPDATE ... WHERE stock >= quantity,
 * so concurrent payments can never take stock below zero. Exported so the order repository can run
 * it inside its payment transaction (pass the transaction client). Returns false if nothing changed.
 */
export async function decrementProductStock(
  client: Prisma.TransactionClient,
  productId: string,
  quantity: number,
): Promise<boolean> {
  if (!Number.isSafeInteger(quantity) || quantity < 1) return false;
  const result = await client.product.updateMany({
    where: { id: productId, stock: { gte: quantity } },
    data: { stock: { decrement: quantity } },
  });
  return result.count === 1;
}

export function createPrismaProductRepository(getClient: () => PrismaClient): ProductRepository {
  return {
    async listActive(filters) {
      const term = filters.q === undefined ? undefined : toSearchTerm(filters.q);
      // A q made only of removed characters (e.g. "%") searches for nothing: no results.
      if (term === '') return { items: [], total: 0 };
      const client = getClient();
      const where = buildWhere(filters, term);
      const [items, total] = await Promise.all([
        client.product.findMany({ where, omit: OMIT, orderBy: ORDER_BY[filters.sort], skip: filters.skip, take: filters.take }),
        client.product.count({ where }),
      ]);
      return { items, total };
    },

    // The id wins: look it up first and only then by slug (slugs shaped like a cuid are also
    // rejected on write, so in practice both can never match different products).
    async findActiveByIdOrSlug(idOrSlug) {
      const client = getClient();
      const byId = await client.product.findFirst({ where: { id: idOrSlug, isActive: true }, omit: OMIT });
      if (byId) return byId;
      return client.product.findFirst({ where: { slug: idOrSlug, isActive: true }, omit: OMIT });
    },

    async countActiveByCategory() {
      const rows = await getClient().product.groupBy({
        by: ['category'],
        where: { isActive: true },
        _count: { _all: true },
      });
      return Object.fromEntries(rows.map((r) => [r.category, r._count._all]));
    },

    async createIfMissing(data) {
      const valid = validateProductInput(data);
      const searchText = buildProductSearchText(valid.name, valid.description);
      return getClient().product.upsert({
        where: { slug: valid.slug },
        create: { ...valid, searchText },
        update: {},
        omit: OMIT,
      });
    },

    async update(id, patch) {
      const valid = validateProductPatch(patch);
      const client = getClient();
      if (Object.keys(valid).length === 0) return client.product.findUnique({ where: { id }, omit: OMIT });
      return client.$transaction(async (tx) => {
        // Row lock: a concurrent edit of name or description cannot leave searchText stale.
        const rows = await tx.$queryRaw<{ name: string; description: string }[]>`
          SELECT "name", "description" FROM "Product" WHERE "id" = ${id} FOR UPDATE`;
        const current = rows[0];
        if (!current) return null;
        const data: Prisma.ProductUpdateInput = { ...valid };
        if (valid.name !== undefined || valid.description !== undefined) {
          data.searchText = buildProductSearchText(
            valid.name ?? current.name,
            valid.description ?? current.description,
          );
        }
        return tx.product.update({ where: { id }, data, omit: OMIT });
      });
    },

    decrementStock(productId, quantity) {
      return decrementProductStock(getClient(), productId, quantity);
    },
  };
}
