import { z } from 'zod';

/** Product id or slug in the URL: cuid (Prisma), UUID (in-memory) and kebab-case slugs all fit here. */
export const ID_OR_SLUG = /^[a-z0-9-]{1,100}$/;

/** Digits only (no sign, decimals, exponent or spaces), then range-checked. */
export const intParam = (message: string, min: number, max: number) =>
  z
    .string({ error: message })
    .regex(/^\d{1,10}$/, { error: message })
    .transform(Number)
    .refine((n) => n >= min && n <= max, { error: message });
