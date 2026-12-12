import { HttpError } from '../lib/http-error';
import { PRODUCT_CATEGORIES, PRODUCT_CATEGORY_LABELS, type ProductCategory } from '../lib/product-categories';
import { toSearchTerm } from '../lib/search-text';
import type { ProductRecord, ProductRepository, ProductSort } from '../repositories/types';

export const PRODUCT_NOT_FOUND = 'Producto no encontrado';

/** What public responses contain. isActive, createdAt and updatedAt are internal. */
export interface PublicProduct {
  id: string;
  slug: string;
  name: string;
  description: string;
  priceCents: number;
  stock: number;
  imageUrl: string;
  category: ProductCategory;
  categoryLabel: string;
}

/** Already-validated catalog query (see product.controller.ts). */
export interface ProductListQuery {
  q?: string;
  category?: ProductCategory;
  minPrice?: number;
  maxPrice?: number;
  inStock?: boolean;
  sort: ProductSort;
  page: number;
  limit: number;
}

export interface ProductPage {
  items: PublicProduct[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface CategorySummary {
  value: ProductCategory;
  label: string;
  /** Active products in the category. */
  count: number;
}

export interface ProductService {
  list(query: ProductListQuery): Promise<ProductPage>;
  /** Active product by id or slug; throws 404 "Producto no encontrado" otherwise. */
  getByIdOrSlug(idOrSlug: string): Promise<PublicProduct>;
  /** Every category, in fixed order, with its count of active products (0 included). */
  listCategories(): Promise<CategorySummary[]>;
}

export function toPublicProduct(p: ProductRecord): PublicProduct {
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    description: p.description,
    priceCents: p.priceCents,
    stock: p.stock,
    imageUrl: p.imageUrl,
    category: p.category,
    categoryLabel: PRODUCT_CATEGORY_LABELS[p.category],
  };
}

export function createProductService(products: ProductRepository): ProductService {
  return {
    async list(query) {
      // %, _ and backslash are ignored in q. If nothing searchable is left (e.g. q="%"), the answer
      // is "no results", never the full catalog. Repositories apply the same toSearchTerm again.
      const q = query.q === undefined ? undefined : toSearchTerm(query.q);
      if (q === '') return { items: [], page: query.page, limit: query.limit, total: 0, totalPages: 0 };
      const { items, total } = await products.listActive({
        ...(q !== undefined && { q }),
        ...(query.category !== undefined && { category: query.category }),
        ...(query.minPrice !== undefined && { minPriceCents: query.minPrice }),
        ...(query.maxPrice !== undefined && { maxPriceCents: query.maxPrice }),
        ...(query.inStock !== undefined && { inStock: query.inStock }),
        sort: query.sort,
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      });
      return {
        items: items.map(toPublicProduct),
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      };
    },

    async getByIdOrSlug(idOrSlug) {
      const product = await products.findActiveByIdOrSlug(idOrSlug);
      if (!product) throw new HttpError(404, PRODUCT_NOT_FOUND);
      return toPublicProduct(product);
    },

    async listCategories() {
      const counts = await products.countActiveByCategory();
      return PRODUCT_CATEGORIES.map((value) => ({
        value,
        label: PRODUCT_CATEGORY_LABELS[value],
        count: counts[value] ?? 0,
      }));
    },
  };
}
