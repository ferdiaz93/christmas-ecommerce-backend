import type { PrismaClient } from '@prisma/client';
import type { CartItemRecord, CartRecord, CartRepository } from '../types';

function toItem(item: {
  id: string;
  cartId: string;
  productId: string;
  quantity: number;
  createdAt: Date;
  updatedAt: Date;
}): CartItemRecord {
  return {
    id: item.id,
    cartId: item.cartId,
    productId: item.productId,
    quantity: item.quantity,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

export function createPrismaCartRepository(getClient: () => PrismaClient): CartRepository {
  return {
    async findByUserId(userId) {
      const cart = await getClient().cart.findUnique({
        where: { userId },
        include: { items: { orderBy: { createdAt: 'asc' } } },
      });
      if (!cart) return null;
      const record: CartRecord = {
        id: cart.id,
        userId: cart.userId,
        couponId: cart.couponId,
        items: cart.items.map(toItem),
      };
      return record;
    },

    async getOrCreate(userId) {
      const cart = await getClient().cart.upsert({
        where: { userId },
        create: { userId },
        update: {},
      });
      return { id: cart.id, userId: cart.userId };
    },

    async findItemForUser(userId, itemId) {
      const item = await getClient().cartItem.findFirst({
        where: { id: itemId, cart: { userId } },
      });
      return item ? toItem(item) : null;
    },

    async findItemByProduct(cartId, productId) {
      const item = await getClient().cartItem.findUnique({
        where: { cartId_productId: { cartId, productId } },
      });
      return item ? toItem(item) : null;
    },

    async insertItem({ cartId, productId, quantity }) {
      const item = await getClient().cartItem.create({
        data: { cartId, productId, quantity },
      });
      return toItem(item);
    },

    async updateItemQuantity(itemId, quantity) {
      const item = await getClient().cartItem.update({
        where: { id: itemId },
        data: { quantity },
      });
      return toItem(item);
    },

    async deleteItem(itemId) {
      await getClient().cartItem.deleteMany({ where: { id: itemId } });
    },

    async clearItems(cartId) {
      await getClient().cartItem.deleteMany({ where: { cartId } });
    },

    async setCouponOnce(cartId, couponId) {
      const updated = await getClient().cart.updateMany({
        where: { id: cartId, couponId: null },
        data: { couponId },
      });
      return updated.count === 1;
    },

    async clearCoupon(cartId) {
      await getClient().cart.updateMany({
        where: { id: cartId },
        data: { couponId: null },
      });
    },
  };
}
