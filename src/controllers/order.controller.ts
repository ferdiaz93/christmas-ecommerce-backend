import type { Request, Response } from 'express';
import { z } from 'zod';
import { HttpError } from '../lib/http-error';
import { parseInput } from '../lib/validation';
import type { OrderService } from '../services/order.service';

/** cuid, UUID and other opaque ids. Prices and status are not accepted. */
const ORDER_ID = /^[a-z0-9-]{1,100}$/;

const placeBodySchema = z.object({});

function requireUserId(req: Request): string {
  if (!req.user) throw new HttpError(401, 'No autenticado');
  return req.user.id;
}

function readOrderId(req: Request): string {
  const orderId: unknown = req.params.orderId;
  if (typeof orderId !== 'string' || !ORDER_ID.test(orderId)) {
    throw new HttpError(404, 'El pedido no existe');
  }
  return orderId;
}

export function createOrderController(orderService: OrderService) {
  return {
    async list(req: Request, res: Response): Promise<void> {
      res.status(200).json(await orderService.list(requireUserId(req)));
    },

    async get(req: Request, res: Response): Promise<void> {
      const order = await orderService.get(requireUserId(req), readOrderId(req));
      res.status(200).json(order);
    },

    async place(req: Request, res: Response): Promise<void> {
      parseInput(placeBodySchema, req.body);
      const order = await orderService.place(requireUserId(req));
      res.status(201).json(order);
    },
  };
}
