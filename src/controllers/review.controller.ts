import type { Request, Response } from 'express';
import { z } from 'zod';
import { HttpError } from '../lib/http-error';
import { parseInput } from '../lib/validation';
import { PRODUCT_NOT_FOUND } from '../services/product.service';
import type { ReviewService } from '../services/review.service';

const TEXT_MAX = 500;
const TEXT_MESSAGE = 'Escribí una reseña';
const TEXT_TOO_LONG = `La reseña puede tener como máximo ${TEXT_MAX} caracteres`;

// Control characters (including NUL, which PostgreSQL rejects in text parameters).
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/** cuid (Prisma), UUID (in-memory) and kebab-case slugs all fit here. */
const ID_OR_SLUG = /^[a-z0-9-]{1,100}$/;

const reviewSchema = z.object({
  text: z
    .string({ error: TEXT_MESSAGE })
    .trim()
    .min(1, { error: TEXT_MESSAGE })
    .max(TEXT_MAX, { error: TEXT_TOO_LONG })
    .refine((value) => !CONTROL_CHARS.test(value), { error: TEXT_MESSAGE }),
});

function requireUserId(req: Request): string {
  if (!req.user) throw new HttpError(401, 'No autenticado');
  return req.user.id;
}

function readProductKey(req: Request): string {
  const idOrSlug: unknown = req.params.idOrSlug;
  if (typeof idOrSlug !== 'string' || !ID_OR_SLUG.test(idOrSlug)) throw new HttpError(404, PRODUCT_NOT_FOUND);
  return idOrSlug;
}

export function createReviewController(reviewService: ReviewService) {
  return {
    async list(req: Request, res: Response): Promise<void> {
      res.status(200).json({ reviews: await reviewService.list(readProductKey(req)) });
    },

    async create(req: Request, res: Response): Promise<void> {
      const input = parseInput(reviewSchema, req.body);
      const review = await reviewService.create(requireUserId(req), readProductKey(req), input.text);
      res.status(201).json({ review });
    },
  };
}
