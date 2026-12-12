import { Prisma, type PrismaClient } from '@prisma/client';
import type { OrderItemRecord, OrderRecord, OrderRepository } from '../types';
import { clearCartOfUser } from './cart.repository';
import { decrementProductStock } from './product.repository';

const orderInclude = {
  // id breaks ties: items of one order are created together, in cart order.
  items: { orderBy: { id: 'asc' } },
} satisfies Prisma.OrderInclude;

type OrderRow = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

function toItem(row: OrderRow['items'][number]): OrderItemRecord {
  return {
    id: row.id,
    orderId: row.orderId,
    productId: row.productId,
    productName: row.productName,
    productSlug: row.productSlug,
    unitPriceCents: row.unitPriceCents,
    quantity: row.quantity,
    lineTotalCents: row.lineTotalCents,
  };
}

function toOrder(row: OrderRow): OrderRecord {
  return {
    id: row.id,
    userId: row.userId,
    status: row.status,
    subtotalCents: row.subtotalCents,
    discountCents: row.discountCents,
    totalCents: row.totalCents,
    couponCode: row.couponCode,
    currency: row.currency,
    shippingAddress: {
      recipientName: row.recipientName,
      phone: row.phone,
      street: row.street,
      apartment: row.apartment,
      city: row.city,
      province: row.province,
      postalCode: row.postalCode,
      notes: row.notes,
    },
    mpPreferenceId: row.mpPreferenceId,
    mpPaymentId: row.mpPaymentId,
    paidAt: row.paidAt,
    stockShortage: row.stockShortage,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    items: row.items.map(toItem),
  };
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

export function createPrismaOrderRepository(getClient: () => PrismaClient): OrderRepository {
  return {
    async create(data) {
      const address = data.shippingAddress;
      // Nested create: the order and its items are inserted in a single transaction.
      const row = await getClient().order.create({
        data: {
          userId: data.userId,
          subtotalCents: data.subtotalCents,
          discountCents: data.discountCents,
          totalCents: data.totalCents,
          couponCode: data.couponCode,
          currency: 'ARS',
          recipientName: address.recipientName,
          phone: address.phone,
          street: address.street,
          apartment: address.apartment,
          city: address.city,
          province: address.province,
          postalCode: address.postalCode,
          notes: address.notes,
          items: {
            create: data.items.map((item) => ({
              productId: item.productId,
              productName: item.productName,
              productSlug: item.productSlug,
              unitPriceCents: item.unitPriceCents,
              quantity: item.quantity,
              lineTotalCents: item.lineTotalCents,
            })),
          },
        },
        include: orderInclude,
      });
      return toOrder(row);
    },

    async setPreferenceId(orderId, preferenceId) {
      await getClient().order.updateMany({ where: { id: orderId }, data: { mpPreferenceId: preferenceId } });
    },

    async findById(id) {
      const row = await getClient().order.findUnique({ where: { id }, include: orderInclude });
      return row ? toOrder(row) : null;
    },

    async findByIdForUser(userId, id) {
      const row = await getClient().order.findFirst({ where: { id, userId }, include: orderInclude });
      return row ? toOrder(row) : null;
    },

    async listByUser(userId, { skip, take }) {
      const client = getClient();
      const where = { userId };
      const [rows, total] = await Promise.all([
        client.order.findMany({
          where,
          include: orderInclude,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip,
          take,
        }),
        client.order.count({ where }),
      ]);
      return { items: rows.map(toOrder), total };
    },

    async markPaid({ orderId, mpPaymentId, paidAt }) {
      try {
        return await getClient().$transaction(async (tx) => {
          // Conditional transition: only one concurrent confirmation can move the order out of
          // PENDING_PAYMENT; the others see count 0 and change nothing.
          const updated = await tx.order.updateMany({
            where: { id: orderId, status: 'PENDING_PAYMENT' },
            data: { status: 'PAID', mpPaymentId, paidAt },
          });
          if (updated.count !== 1) return false;

          const order = await tx.order.findUnique({
            where: { id: orderId },
            select: { userId: true, items: { select: { productId: true, quantity: true }, orderBy: { id: 'asc' } } },
          });
          if (!order) return false;

          let shortage = false;
          for (const item of order.items) {
            if (!(await decrementProductStock(tx, item.productId, item.quantity))) shortage = true;
          }
          // The money is already charged: the order stays PAID and the admin sees the shortage.
          if (shortage) await tx.order.update({ where: { id: orderId }, data: { stockShortage: true } });

          await clearCartOfUser(tx, order.userId);
          return true;
        });
      } catch (err) {
        // mpPaymentId is unique: that payment already paid another order. The transaction rolled back.
        if (isUniqueViolation(err)) return false;
        throw err;
      }
    },
  };
}
