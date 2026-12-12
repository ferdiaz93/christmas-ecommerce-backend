import { HttpError } from '../lib/http-error';
import type {
  OrderRecord,
  OrderRepository,
  OrderStatus,
  ShippingAddressInput,
  ShippingAddressRepository,
} from '../repositories/types';
import type { CartService } from './cart.service';
import type { GatewayPayment, PaymentGateway } from './payment-gateway';

export const ORDER_NOT_FOUND = 'Pedido no encontrado';
export const CART_EMPTY = 'Tu carrito está vacío';
export const SHIPPING_ADDRESS_REQUIRED = 'Completá tu dirección de envío en el perfil';
export const ORDER_TOTAL_INVALID = 'El total del pedido debe ser mayor a cero';
export const outOfStockMessage = (productName: string) =>
  `No hay stock suficiente de «${productName}». Ajustá la cantidad en el carrito`;

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  PENDING_PAYMENT: 'Pendiente de pago',
  PAID: 'Pagada',
};

/** Same format as the other ids in the API: cuid (Prisma) or UUID (in-memory). */
const ORDER_ID = /^[a-z0-9-]{1,100}$/;

export interface PublicOrderItem {
  productName: string;
  productSlug: string;
  unitPriceCents: number;
  quantity: number;
  lineTotalCents: number;
}

/** What the customer sees. Never userId, mpPreferenceId, mpPaymentId nor stockShortage. */
export interface PublicOrder {
  id: string;
  status: OrderStatus;
  statusLabel: string;
  items: PublicOrderItem[];
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  couponCode: string | null;
  currency: string;
  shippingAddress: ShippingAddressInput;
  paidAt: Date | null;
  createdAt: Date;
}

/** Same pagination shape as the catalog and the reviews. */
export interface OrderPage {
  items: PublicOrder[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface OrderListQuery {
  page: number;
  limit: number;
}

export type ConfirmOutcome = 'paid' | 'already_paid' | 'ignored';

export interface OrderServiceConfig {
  /** Origin of the frontend (FRONTEND_URL), base of the back_urls. */
  frontendUrl: string;
  /** MP_NOTIFICATION_URL; undefined in dev without a public URL (use refresh-payment instead). */
  notificationUrl: string | undefined;
}

export interface OrderService {
  /**
   * Builds the order from the session user's cart (server prices, server coupon) and profile address,
   * then creates the Mercado Pago preference. The cart is NOT emptied here, only when the payment is
   * confirmed. Throws PaymentGatewayError if Mercado Pago fails (the order stays PENDING_PAYMENT).
   */
  checkout(userId: string): Promise<{ order: PublicOrder; initPoint: string }>;
  listForUser(userId: string, query: OrderListQuery): Promise<OrderPage>;
  /** 404 if the order does not exist or belongs to another user. */
  getForUser(userId: string, orderId: string): Promise<PublicOrder>;
  /**
   * Asks Mercado Pago (server side) for an approved payment of the user's order and confirms it.
   * Accepts nothing from the client but the order id; 404 if the order is not the user's.
   */
  refreshPayment(userId: string, orderId: string): Promise<PublicOrder>;
  /** Webhook path: reads the payment from Mercado Pago (never from the request body) and confirms it. */
  handlePaymentNotification(paymentId: string): Promise<ConfirmOutcome>;
  /**
   * The only way an order becomes PAID. Requires status "approved", an existing order as
   * external_reference, currency ARS and the exact total in cents. Atomic and idempotent.
   */
  confirmPayment(payment: GatewayPayment): Promise<ConfirmOutcome>;
}

export function toPublicOrder(order: OrderRecord): PublicOrder {
  const a = order.shippingAddress;
  return {
    id: order.id,
    status: order.status,
    statusLabel: ORDER_STATUS_LABELS[order.status],
    items: order.items.map((item) => ({
      productName: item.productName,
      productSlug: item.productSlug,
      unitPriceCents: item.unitPriceCents,
      quantity: item.quantity,
      lineTotalCents: item.lineTotalCents,
    })),
    subtotalCents: order.subtotalCents,
    discountCents: order.discountCents,
    totalCents: order.totalCents,
    couponCode: order.couponCode,
    currency: order.currency,
    shippingAddress: {
      recipientName: a.recipientName,
      phone: a.phone,
      street: a.street,
      apartment: a.apartment,
      city: a.city,
      province: a.province,
      postalCode: a.postalCode,
      notes: a.notes,
    },
    paidAt: order.paidAt,
    createdAt: order.createdAt,
  };
}

/** Short reference shown in Mercado Pago: last 8 characters of the id, uppercase. */
export function shortOrderId(id: string): string {
  return id.replace(/-/g, '').slice(-8).toUpperCase();
}

/** Pesos with decimals -> integer cents, only for comparing against stored cents. */
function toCents(amount: number): number {
  return Math.round(amount * 100);
}

/** Only ids, never payer data or raw gateway responses. */
function logIgnored(reason: string, orderId: string): void {
  console.warn(`[payments] payment not applied: ${reason} order=${orderId}`);
}

export function createOrderService(deps: {
  orders: OrderRepository;
  addresses: ShippingAddressRepository;
  cartService: CartService;
  gateway: PaymentGateway;
  config: OrderServiceConfig;
}): OrderService {
  const { orders, addresses, cartService, gateway, config } = deps;

  function backUrl(orderId: string): string {
    const url = new URL('/checkout/resultado', config.frontendUrl);
    url.searchParams.set('order', orderId);
    return url.toString();
  }

  async function confirmPayment(payment: GatewayPayment): Promise<ConfirmOutcome> {
    if (payment.status !== 'approved') return 'ignored';
    const ref = payment.externalReference;
    if (ref === null || !ORDER_ID.test(ref)) return 'ignored';
    const order = await orders.findById(ref);
    if (!order) return 'ignored';
    if (payment.currencyId !== 'ARS') {
      logIgnored('currency mismatch', order.id);
      return 'ignored';
    }
    if (!Number.isFinite(payment.transactionAmount) || toCents(payment.transactionAmount) !== order.totalCents) {
      logIgnored('amount mismatch', order.id);
      return 'ignored';
    }
    if (order.status === 'PAID') return order.mpPaymentId === payment.id ? 'already_paid' : 'ignored';
    const paid = await orders.markPaid({ orderId: order.id, mpPaymentId: payment.id, paidAt: new Date() });
    if (paid) return 'paid';
    // Lost a race against another confirmation, or this payment already paid another order.
    const current = await orders.findById(order.id);
    return current?.status === 'PAID' && current.mpPaymentId === payment.id ? 'already_paid' : 'ignored';
  }

  async function requireOwnOrder(userId: string, orderId: string): Promise<OrderRecord> {
    if (!ORDER_ID.test(orderId)) throw new HttpError(404, ORDER_NOT_FOUND);
    const order = await orders.findByIdForUser(userId, orderId);
    if (!order) throw new HttpError(404, ORDER_NOT_FOUND);
    return order;
  }

  return {
    async checkout(userId) {
      // Same totals as GET /cart: active products, current prices and the cart's coupon.
      const cart = await cartService.getCart(userId);
      if (cart.items.length === 0) throw new HttpError(400, CART_EMPTY);

      const address = await addresses.findByUserId(userId);
      if (!address) throw new HttpError(400, SHIPPING_ADDRESS_REQUIRED);

      for (const item of cart.items) {
        if (item.quantity > item.product.stock) throw new HttpError(409, outOfStockMessage(item.product.name));
      }
      if (!Number.isSafeInteger(cart.totalCents) || cart.totalCents <= 0) throw new HttpError(400, ORDER_TOTAL_INVALID);

      const order = await orders.create({
        userId,
        subtotalCents: cart.subtotalCents,
        discountCents: cart.discountCents,
        totalCents: cart.totalCents,
        couponCode: cart.coupon?.code ?? null,
        shippingAddress: {
          recipientName: address.recipientName,
          phone: address.phone,
          street: address.street,
          apartment: address.apartment,
          city: address.city,
          province: address.province,
          postalCode: address.postalCode,
          notes: address.notes,
        },
        items: cart.items.map((item) => ({
          productId: item.product.id,
          productName: item.product.name,
          productSlug: item.product.slug,
          unitPriceCents: item.product.priceCents,
          quantity: item.quantity,
          lineTotalCents: item.lineTotalCents,
        })),
      });

      const success = backUrl(order.id);
      const preference = await gateway.createPreference({
        orderId: order.id,
        title: `Pedido navideño #${shortOrderId(order.id)}`,
        totalCents: order.totalCents,
        notificationUrl: config.notificationUrl,
        backUrls: { success, failure: success, pending: success },
        autoReturn: success.startsWith('https://'),
      });
      await orders.setPreferenceId(order.id, preference.preferenceId);
      return { order: toPublicOrder(order), initPoint: preference.initPoint };
    },

    async listForUser(userId, query) {
      const { items, total } = await orders.listByUser(userId, {
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      });
      return {
        items: items.map(toPublicOrder),
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      };
    },

    async getForUser(userId, orderId) {
      return toPublicOrder(await requireOwnOrder(userId, orderId));
    },

    async refreshPayment(userId, orderId) {
      const order = await requireOwnOrder(userId, orderId);
      if (order.status === 'PAID') return toPublicOrder(order);
      const payment = await gateway.findApprovedPaymentByExternalReference(order.id);
      if (payment) await confirmPayment(payment);
      return toPublicOrder(await requireOwnOrder(userId, orderId));
    },

    async handlePaymentNotification(paymentId) {
      const payment = await gateway.getPayment(paymentId);
      if (!payment) return 'ignored';
      return confirmPayment(payment);
    },

    confirmPayment,
  };
}
