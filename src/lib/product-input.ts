import { z } from 'zod';
import { InvalidProductError } from '../repositories/errors';
import { PRODUCT_CATEGORIES } from './product-categories';

/** Upper bounds that keep values inside PostgreSQL INTEGER and reasonable for a store. */
export const PRODUCT_LIMITS = {
  slugMax: 100,
  nameMax: 120,
  descriptionMax: 2000,
  imageUrlMax: 2048,
  priceCentsMax: 100_000_000, // 1,000,000.00
  stockMax: 1_000_000,
} as const;

/** Lowercase kebab-case: "arbol-pino-nevado-180". */
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname.length > 0 && url.username === '' && url.password === '';
  } catch {
    return false;
  }
}

/**
 * Rules every stored product must satisfy, enforced by both repository implementations on write
 * (seed today, admin panel later). Money is integer cents; imageUrl must be an absolute https URL.
 */
export const productInputSchema = z.object({
  slug: z.string().min(1).max(PRODUCT_LIMITS.slugMax).regex(SLUG_PATTERN),
  name: z.string().trim().min(1).max(PRODUCT_LIMITS.nameMax),
  description: z.string().trim().min(1).max(PRODUCT_LIMITS.descriptionMax),
  priceCents: z.number().int().min(0).max(PRODUCT_LIMITS.priceCentsMax),
  stock: z.number().int().min(0).max(PRODUCT_LIMITS.stockMax),
  imageUrl: z.string().max(PRODUCT_LIMITS.imageUrlMax).refine(isHttpsUrl),
  category: z.enum(PRODUCT_CATEGORIES),
  isActive: z.boolean().default(true),
});

export type ProductInput = z.input<typeof productInputSchema>;
export type ValidProductInput = z.output<typeof productInputSchema>;

/** Throws InvalidProductError naming the first invalid field (never its value). */
export function validateProductInput(data: ProductInput): ValidProductInput {
  const result = productInputSchema.safeParse(data);
  if (!result.success) {
    const field = result.error.issues[0]?.path.join('.') || 'product';
    throw new InvalidProductError(field);
  }
  return result.data;
}
