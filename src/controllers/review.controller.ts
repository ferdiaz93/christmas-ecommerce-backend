import type { Request, Response } from 'express';
import { z } from 'zod';
import { HttpError } from '../lib/http-error';
import { ID_OR_SLUG, intParam } from '../lib/product-params';
import { ANGLE_BRACKETS, INVISIBLE_CHARS_EXCEPT_NEWLINE } from '../lib/text-safety';
import { parseInput } from '../lib/validation';
import { PRODUCT_QUERY_LIMITS } from './product.controller';
import { PRODUCT_NOT_FOUND } from '../services/product.service';
import type { ReviewService } from '../services/review.service';

export const REVIEW_BODY_LIMITS = { min: 3, max: 1000 } as const;

const BODY_MESSAGE = 'La reseña debe enviarse como un objeto JSON con el campo «body»';
const LENGTH_MESSAGE = `La reseña debe tener entre ${REVIEW_BODY_LIMITS.min} y ${REVIEW_BODY_LIMITS.max} caracteres`;
const INVALID_CHARS_MESSAGE = 'La reseña contiene caracteres no permitidos';
const ANGLE_BRACKETS_MESSAGE = 'La reseña no puede contener los caracteres < ni >';

/** Length in code points, like char_length() in the database CHECK (an emoji counts as 1). */
const codePoints = (value: string) => Array.from(value).length;

/**
 * Reviews are shown to other users: invisible chars are rejected on the raw value (before trim;
 * only \n is allowed), then the text is trimmed, and < or > are rejected.
 */
const reviewBodySchema = z.strictObject(
  {
    body: z
      .string({ error: LENGTH_MESSAGE })
      .refine((value) => !INVISIBLE_CHARS_EXCEPT_NEWLINE.test(value), {
        error: INVALID_CHARS_MESSAGE,
        abort: true,
      })
      .trim()
      .refine(
        (value) => codePoints(value) >= REVIEW_BODY_LIMITS.min && codePoints(value) <= REVIEW_BODY_LIMITS.max,
        { error: LENGTH_MESSAGE, abort: true },
      )
      .refine((value) => !ANGLE_BRACKETS.test(value), { error: ANGLE_BRACKETS_MESSAGE }),
  },
  // Covers a non-object body and unknown keys (userId, productId, author...): the author comes
  // from the session and the product from the URL.
  { error: BODY_MESSAGE },
);

/** Same params, limits and messages as the catalog listing (GET /products). */
const listQuerySchema = z.object({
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
});

const QUERY_KEYS = ['page', 'limit'] as const;

/** Like the catalog: a repeated param is a 400, an empty value counts as absent, unknown params are ignored. */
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

/** Malformed values cannot match any product: 404 without querying, as in the catalog detail. */
function productParam(req: Request): string {
  const idOrSlug: unknown = req.params.idOrSlug;
  if (typeof idOrSlug !== 'string' || !ID_OR_SLUG.test(idOrSlug)) throw new HttpError(404, PRODUCT_NOT_FOUND);
  return idOrSlug;
}

function requireUser(req: Request) {
  if (!req.user) throw new HttpError(401, 'No autenticado');
  return req.user;
}

export function createReviewController(reviewService: ReviewService) {
  return {
    async list(req: Request, res: Response): Promise<void> {
      const idOrSlug = productParam(req);
      const query = parseInput(listQuerySchema, pickListQuery(req.query));
      res.status(200).json(await reviewService.listForProduct(idOrSlug, query));
    },

    async create(req: Request, res: Response): Promise<void> {
      const user = requireUser(req);
      const idOrSlug = productParam(req);
      const { body } = parseInput(reviewBodySchema, req.body);
      const review = await reviewService.create(idOrSlug, user.id, body);
      res.status(201).json({ review });
    },
  };
}
