import type { PrismaClient } from '@prisma/client';
import type { NewOrder, OrderRecord, OrderRepository } from '../types';

function toOrder(order: {
  id: string;
  userId: string;
  status: OrderRecord['status'];
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  couponCode: string | null;
  shippingStreet: string;
  shippingCity: string;
  shippingProvince: string;
  shippingPostalCode: string;
  createdAt: Date;
  items: Array<{
    id: string;
    orderId: string;
    productId: string;
    productName: string;
    quantity: number;
    unitPriceCents: number;
    lineTotalCents: number;
  }>;
}): OrderRecord {
  return {
    id: order.id,
    userId: order.userId,
    status: order.status,
    subtotalCents: order.subtotalCents,
    discountCents: order.discountCents,
    totalCents: order.totalCents,
    couponCode: order.couponCode,
    shippingAddress: {
      street: order.shippingStreet,
      city: order.shippingCity,
      province: order.shippingProvince,
      postalCode: order.shippingPostalCode,
    },
    createdAt: order.createdAt,
    items: order.items.map((item) => ({
      id: item.id,
      orderId: item.orderId,
      productId: item.productId,
      productName: item.productName,
      quantity: item.quantity,
      unitPriceCents: item.unitPriceCents,
      lineTotalCents: item.lineTotalCents,
    })),
  };
}

export function createPrismaOrderRepository(getClient: () => PrismaClient): OrderRepository {
  return {
    async listByUserId(userId) {
      const orders = await getClient().order.findMany({
        where: { userId },
        include: { items: { orderBy: { id: 'asc' } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      return orders.map(toOrder);
    },

    async findByIdForUser(userId, orderId) {
      const order = await getClient().order.findFirst({
        where: { id: orderId, userId },
        include: { items: { orderBy: { id: 'asc' } } },
      });
      return order ? toOrder(order) : null;
    },

    async create(order: NewOrder) {
      const created = await getClient().order.create({
        data: {
          userId: order.userId,
          subtotalCents: order.subtotalCents,
          discountCents: order.discountCents,
          totalCents: order.totalCents,
          couponCode: order.couponCode,
          shippingStreet: order.shippingAddress.street,
          shippingCity: order.shippingAddress.city,
          shippingProvince: order.shippingAddress.province,
          shippingPostalCode: order.shippingAddress.postalCode,
          items: {
            create: order.items.map((item) => ({
              productId: item.productId,
              productName: item.productName,
              quantity: item.quantity,
              unitPriceCents: item.unitPriceCents,
              lineTotalCents: item.lineTotalCents,
            })),
          },
        },
        include: { items: true },
      });
      return toOrder(created);
    },
  };
}
