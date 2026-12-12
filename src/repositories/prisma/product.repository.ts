import type { Prisma, PrismaClient } from '@prisma/client';
import { validateProductInput } from '../../lib/product-input';
import { buildProductSearchText, normalizeSearchText } from '../../lib/search-text';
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
 * Query builder only: `contains` is sent as a bound parameter and Prisma escapes % and _.
 * q is normalized like searchText (lowercase, no diacritics), so the match ignores case and accents.
 */
function buildWhere(f: ProductListFilters): Prisma.ProductWhereInput {
  const where: Prisma.ProductWhereInput = { isActive: true };
  if (f.q !== undefined) where.searchText = { contains: normalizeSearchText(f.q) };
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

export function createPrismaProductRepository(getClient: () => PrismaClient): ProductRepository {
  return {
    async listActive(filters) {
      const client = getClient();
      const where = buildWhere(filters);
      const [items, total] = await Promise.all([
        client.product.findMany({ where, omit: OMIT, orderBy: ORDER_BY[filters.sort], skip: filters.skip, take: filters.take }),
        client.product.count({ where }),
      ]);
      return { items, total };
    },

    findActiveByIdOrSlug: (idOrSlug) =>
      getClient().product.findFirst({
        where: { isActive: true, OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
        omit: OMIT,
      }),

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
  };
}
