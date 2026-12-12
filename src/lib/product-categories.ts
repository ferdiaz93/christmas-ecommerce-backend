/**
 * Product categories. Values match the Prisma enum ProductCategory (English, used in the API and
 * the database); labels are the Spanish text to show to the user.
 */
export const PRODUCT_CATEGORIES = ['TREES', 'ORNAMENTS', 'LIGHTS', 'DECORATIONS', 'GIFTS', 'APPAREL'] as const;

export type ProductCategory = (typeof PRODUCT_CATEGORIES)[number];

export const PRODUCT_CATEGORY_LABELS: Readonly<Record<ProductCategory, string>> = {
  TREES: 'Árboles',
  ORNAMENTS: 'Adornos',
  LIGHTS: 'Luces',
  DECORATIONS: 'Decoración',
  GIFTS: 'Regalos',
  APPAREL: 'Indumentaria',
};

export function isProductCategory(value: unknown): value is ProductCategory {
  return typeof value === 'string' && (PRODUCT_CATEGORIES as readonly string[]).includes(value);
}
