import type { Request, Response } from 'express';
import { z } from 'zod';
import { HttpError } from '../lib/http-error';
import { PRODUCT_CATEGORIES } from '../lib/product-categories';
import { parseInput } from '../lib/validation';
import { PRODUCT_NOT_FOUND, type ProductService } from '../services/product.service';

export const PRODUCT_QUERY_LIMITS = {
  qMax: 100,
  limitMax: 50,
  limitDefault: 12,
  pageMax: 10_000,
  priceMax: 100_000_000,
} as const;

const QUERY_KEYS = ['q', 'category', 'minPrice', 'maxPrice', 'inStock', 'sort', 'page', 'limit'] as const;

// Control characters (including NUL, which PostgreSQL rejects in text parameters).
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/** Digits only (no sign, decimals, exponent or spaces), then range-checked. */
const intParam = (message: string, min: number, max: number) =>
  z
    .string({ error: message })
    .regex(/^\d{1,10}$/, { error: message })
    .transform(Number)
    .refine((n) => n >= min && n <= max, { error: message });

const MIN_PRICE_INVALID = 'El precio mínimo debe ser un número entero de centavos mayor o igual a 0';
const MAX_PRICE_INVALID = 'El precio máximo debe ser un número entero de centavos mayor o igual a 0';

const listQuerySchema = z
  .object({
    q: z
      .string({ error: 'La búsqueda no es válida' })
      .trim()
      .max(PRODUCT_QUERY_LIMITS.qMax, {
        error: `La búsqueda debe tener como máximo ${PRODUCT_QUERY_LIMITS.qMax} caracteres`,
      })
      .refine((v) => !CONTROL_CHARS.test(v), { error: 'La búsqueda contiene caracteres no permitidos' })
      // Whitespace-only search means "no search".
      .transform((v) => (v === '' ? undefined : v))
      .optional(),
    category: z
      .enum(PRODUCT_CATEGORIES, {
        error: `La categoría no es válida (usá ${PRODUCT_CATEGORIES.join(', ')})`,
      })
      .optional(),
    minPrice: intParam(MIN_PRICE_INVALID, 0, PRODUCT_QUERY_LIMITS.priceMax).optional(),
    maxPrice: intParam(MAX_PRICE_INVALID, 0, PRODUCT_QUERY_LIMITS.priceMax).optional(),
    inStock: z
      .enum(['true', 'false'], { error: 'El filtro inStock debe ser "true" o "false"' })
      .transform((v) => v === 'true')
      .optional(),
    sort: z
      .enum(['newest', 'price_asc', 'price_desc', 'name_asc'], {
        error: 'El orden no es válido (usá newest, price_asc, price_desc o name_asc)',
      })
      .default('newest'),
    page: intParam(
      `La página debe ser un número entero entre 1 y ${PRODUCT_QUERY_LIMITS.pageMax}`,
      1,
      PRODUCT_QUERY_LIMITS.pageMax,
    ).default(1),
    limit: intParam(
      `El límite debe ser un número entero entre 1 y ${PRODUCT_QUERY_LIMITS.limitMax}`,
      1,
      PRODUCT_QUERY_LIMITS.limitMax,
    ).default(PRODUCT_QUERY_LIMITS.limitDefault),
  })
  .refine((v) => v.minPrice === undefined || v.maxPrice === undefined || v.minPrice <= v.maxPrice, {
    error: 'El precio mínimo no puede ser mayor que el máximo',
  });

/**
 * Picks only the known query params. A repeated param (?q=a&q=b arrives as an array) is a 400;
 * an empty value (?category=) counts as absent. Unknown params are ignored.
 */
function pickListQuery(query: Request['query']): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  for (const key of QUERY_KEYS) {
    const value: unknown = query[key];
    if (Array.isArray(value)) throw new HttpError(400, `El parámetro ${key} no puede repetirse`);
    if (value === undefined || value === '') continue;
    picked[key] = value;
  }
  return picked;
}

/** cuid (Prisma), UUID (in-memory) and kebab-case slugs all fit here. */
const ID_OR_SLUG = /^[a-z0-9-]{1,100}$/;

export function createProductController(productService: ProductService) {
  return {
    async list(req: Request, res: Response): Promise<void> {
      const query = parseInput(listQuerySchema, pickListQuery(req.query));
      res.status(200).json(await productService.list(query));
    },

    async categories(_req: Request, res: Response): Promise<void> {
      res.status(200).json({ categories: await productService.listCategories() });
    },

    async detail(req: Request, res: Response): Promise<void> {
      const idOrSlug: unknown = req.params.idOrSlug;
      // Malformed values cannot match any product: answer 404 without querying.
      if (typeof idOrSlug !== 'string' || !ID_OR_SLUG.test(idOrSlug)) throw new HttpError(404, PRODUCT_NOT_FOUND);
      res.status(200).json({ product: await productService.getByIdOrSlug(idOrSlug) });
    },
  };
}
