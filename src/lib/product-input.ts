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
 * Slugs that would collide with fixed routes under /products (GET /products/categories would
 * shadow a product with that slug). Add new entries here when a route like /products/<word> appears.
 */
export const RESERVED_PRODUCT_SLUGS: readonly string[] = ['categories'];

/**
 * Shape of a Prisma cuid (the product id): "c" + 24 lowercase alphanumerics. Slugs with this shape
 * are rejected so a slug can never be mistaken for another product's id in GET /products/:idOrSlug.
 */
export const CUID_LIKE_PATTERN = /^c[a-z0-9]{24}$/;

/** Field rules of the full input (create). The patch (update) uses all of them except slug. */
const productFields = {
  slug: z
    .string()
    .min(1)
    .max(PRODUCT_LIMITS.slugMax)
    .regex(SLUG_PATTERN)
    .refine((v) => !RESERVED_PRODUCT_SLUGS.includes(v))
    .refine((v) => !CUID_LIKE_PATTERN.test(v)),
  name: z.string().trim().min(1).max(PRODUCT_LIMITS.nameMax),
  description: z.string().trim().min(1).max(PRODUCT_LIMITS.descriptionMax),
  priceCents: z.number().int().min(0).max(PRODUCT_LIMITS.priceCentsMax),
  stock: z.number().int().min(0).max(PRODUCT_LIMITS.stockMax),
  imageUrl: z.string().max(PRODUCT_LIMITS.imageUrlMax).refine(isHttpsUrl),
  category: z.enum(PRODUCT_CATEGORIES),
  isActive: z.boolean(),
};

/**
 * Rules every stored product must satisfy, enforced by both repository implementations on write
 * (seed today, admin panel later). Money is integer cents; imageUrl must be an absolute https URL.
 */
export const productInputSchema = z.object({
  ...productFields,
  isActive: productFields.isActive.default(true),
});

/**
 * Fields that can be edited after creation: all but slug. The slug is fixed once the product exists
 * (the seed finds its products by slug, so a renamed slug would make it create the product again).
 */
const { slug: _fixedSlug, ...editableProductFields } = productFields;

/**
 * Partial edit: same rules per field, every field optional, no defaults (a missing isActive does
 * not reactivate a product) and unknown keys rejected (slug, searchText, id, createdAt... cannot be
 * set: they fail as "unknownField").
 */
export const productPatchSchema = z.strictObject(editableProductFields).partial();

export type ProductInput = z.input<typeof productInputSchema>;
export type ValidProductInput = z.output<typeof productInputSchema>;
export type ProductPatch = z.input<typeof productPatchSchema>;
export type ValidProductPatch = z.output<typeof productPatchSchema>;

function firstInvalidField(error: z.ZodError): string {
  const issue = error.issues[0];
  // Never echo an unknown key: it comes from the caller and may end up in a log.
  if (issue?.code === 'unrecognized_keys') return 'unknownField';
  return issue?.path.join('.') || 'product';
}

/** Throws InvalidProductError naming the first invalid field (never its value). */
export function validateProductInput(data: ProductInput): ValidProductInput {
  const result = productInputSchema.safeParse(data);
  if (!result.success) throw new InvalidProductError(firstInvalidField(result.error));
  return result.data;
}

/** Same as validateProductInput for a partial edit. Keys with value undefined are dropped. */
export function validateProductPatch(data: ProductPatch): ValidProductPatch {
  const result = productPatchSchema.safeParse(data);
  if (!result.success) throw new InvalidProductError(firstInvalidField(result.error));
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(result.data)) if (value !== undefined) clean[key] = value;
  return clean as ValidProductPatch;
}
