import { HttpError } from '../lib/http-error';
import type {
  CartRepository,
  CouponRepository,
  OrderRecord,
  OrderRepository,
  ProductRepository,
  ShippingAddress,
  UserRecord,
  UserRepository,
} from '../repositories/types';

export const ORDER_NOT_FOUND = 'El pedido no existe';
export const ORDER_NEEDS_ITEMS = 'El carrito está vacío';
export const ORDER_NEEDS_ADDRESS = 'Confirmá tu dirección de envío antes de comprar';

export interface PublicOrderItem {
  id: string;
  productId: string;
  productName: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
}

export interface PublicOrder {
  id: string;
  status: OrderRecord['status'];
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  coupon: { code: string } | null;
  shippingAddress: ShippingAddress;
  /** Null until a payment gateway is connected. The client cannot set this. */
  paymentUrl: null;
  createdAt: string;
  items: PublicOrderItem[];
}

export interface OrderService {
  list(userId: string): Promise<{ orders: PublicOrder[] }>;
  get(userId: string, orderId: string): Promise<PublicOrder>;
  /** Turns the current cart into an order. Totals come from the catalog, never from the client. */
  place(userId: string): Promise<PublicOrder>;
}

function percentDiscount(subtotalCents: number, percentOff: number): number {
  const discount = Math.floor((subtotalCents * percentOff) / 100);
  if (!Number.isSafeInteger(discount) || discount < 0 || discount > subtotalCents) {
    throw new HttpError(400, 'La cantidad no es válida');
  }
  return discount;
}

function toPublic(order: OrderRecord): PublicOrder {
  return {
    id: order.id,
    status: order.status,
    subtotalCents: order.subtotalCents,
    discountCents: order.discountCents,
    totalCents: order.totalCents,
    coupon: order.couponCode ? { code: order.couponCode } : null,
    shippingAddress: { ...order.shippingAddress },
    paymentUrl: null,
    createdAt: order.createdAt.toISOString(),
    items: order.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      productName: item.productName,
      quantity: item.quantity,
      unitPriceCents: item.unitPriceCents,
      lineTotalCents: item.lineTotalCents,
    })),
  };
}

function savedAddress(user: UserRecord): ShippingAddress | null {
  const { shippingStreet, shippingCity, shippingProvince, shippingPostalCode } = user;
  if (!shippingStreet || !shippingCity || !shippingProvince || !shippingPostalCode) return null;
  return {
    street: shippingStreet,
    city: shippingCity,
    province: shippingProvince,
    postalCode: shippingPostalCode,
  };
}

export function createOrderService(
  orders: OrderRepository,
  carts: CartRepository,
  products: ProductRepository,
  coupons: CouponRepository,
  users: UserRepository,
): OrderService {
  return {
    async list(userId) {
      const rows = await orders.listByUserId(userId);
      return { orders: rows.map(toPublic) };
    },

    async get(userId, orderId) {
      const order = await orders.findByIdForUser(userId, orderId);
      if (!order) throw new HttpError(404, ORDER_NOT_FOUND);
      return toPublic(order);
    },

    async place(userId) {
      const cart = await carts.findByUserId(userId);
      if (!cart) throw new HttpError(400, ORDER_NEEDS_ITEMS);

      const items: Array<{
        productId: string;
        productName: string;
        quantity: number;
        unitPriceCents: number;
        lineTotalCents: number;
      }> = [];
      let subtotalCents = 0;
      for (const item of cart.items) {
        const product = await products.findActiveByIdOrSlug(item.productId);
        if (!product) continue;
        const lineTotalCents = product.priceCents * item.quantity;
        if (!Number.isSafeInteger(lineTotalCents)) throw new HttpError(400, 'La cantidad no es válida');
        subtotalCents += lineTotalCents;
        items.push({
          productId: product.id,
          productName: product.name,
          quantity: item.quantity,
          unitPriceCents: product.priceCents,
          lineTotalCents,
        });
      }
      if (items.length === 0 || !Number.isSafeInteger(subtotalCents)) {
        throw new HttpError(400, ORDER_NEEDS_ITEMS);
      }

      const user = await users.findById(userId);
      const shippingAddress = user ? savedAddress(user) : null;
      if (!shippingAddress) throw new HttpError(400, ORDER_NEEDS_ADDRESS);

      const coupon = cart.couponId ? await coupons.findActiveById(cart.couponId) : null;
      const discountCents = coupon ? percentDiscount(subtotalCents, coupon.percentOff) : 0;
      const created = await orders.create({
        userId,
        subtotalCents,
        discountCents,
        totalCents: subtotalCents - discountCents,
        couponCode: coupon?.code ?? null,
        shippingAddress,
        items,
      });
      await carts.clearItems(cart.id);
      await carts.clearCoupon(cart.id);
      return toPublic(created);
    },
  };
}
