import type { Request, Response } from 'express';
import { z } from 'zod';
import { HttpError } from '../lib/http-error';
import { parseInput } from '../lib/validation';
import type { CartService } from '../services/cart.service';

const QUANTITY_MESSAGE = 'La cantidad debe ser un número entero entre 1 y 1000';
const PRODUCT_MESSAGE = 'El producto no es válido';

/** cuid, UUID and kebab-case slugs. */
const ID_OR_SLUG = /^[a-z0-9-]{1,100}$/;

const quantitySchema = z
  .number({ error: QUANTITY_MESSAGE })
  .int({ error: QUANTITY_MESSAGE })
  .min(1, { error: QUANTITY_MESSAGE })
  .max(1000, { error: QUANTITY_MESSAGE });

const addBodySchema = z.object({
  productId: z.string({ error: PRODUCT_MESSAGE }).regex(ID_OR_SLUG, { error: PRODUCT_MESSAGE }),
  quantity: quantitySchema.optional(),
});

const quantityBodySchema = z.object({
  quantity: quantitySchema,
});

const COUPON_MESSAGE = 'El cupón no es válido';

const couponBodySchema = z.object({
  code: z
    .string({ error: COUPON_MESSAGE })
    .trim()
    .min(1, { error: COUPON_MESSAGE })
    .max(32, { error: COUPON_MESSAGE })
    .transform((value) => value.toUpperCase())
    .refine((value) => /^[A-Z0-9]+$/.test(value), { error: COUPON_MESSAGE }),
});

function requireUserId(req: Request): string {
  if (!req.user) throw new HttpError(401, 'No autenticado');
  return req.user.id;
}

function readItemId(req: Request): string {
  const itemId: unknown = req.params.itemId;
  if (typeof itemId !== 'string' || !ID_OR_SLUG.test(itemId)) {
    throw new HttpError(404, 'El producto no está en el carrito');
  }
  return itemId;
}

export function createCartController(cartService: CartService) {
  return {
    async get(req: Request, res: Response): Promise<void> {
      res.status(200).json(await cartService.getCart(requireUserId(req)));
    },

    async add(req: Request, res: Response): Promise<void> {
      const body = parseInput(addBodySchema, req.body);
      const cart = await cartService.addItem(requireUserId(req), body.productId, body.quantity ?? 1);
      res.status(200).json(cart);
    },

    async update(req: Request, res: Response): Promise<void> {
      const body = parseInput(quantityBodySchema, req.body);
      const cart = await cartService.setQuantity(requireUserId(req), readItemId(req), body.quantity);
      res.status(200).json(cart);
    },

    async remove(req: Request, res: Response): Promise<void> {
      const cart = await cartService.removeItem(requireUserId(req), readItemId(req));
      res.status(200).json(cart);
    },

    async applyCoupon(req: Request, res: Response): Promise<void> {
      const body = parseInput(couponBodySchema, req.body);
      const cart = await cartService.applyCoupon(requireUserId(req), body.code);
      res.status(200).json(cart);
    },
  };
}
