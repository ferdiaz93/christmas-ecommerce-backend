import { HttpError } from '../lib/http-error';
import { PRODUCT_NOT_FOUND, toPublicProduct, type PublicProduct } from './product.service';
import type { CartRepository, CouponRepository, ProductRepository } from '../repositories/types';

export const CART_ITEM_NOT_FOUND = 'El producto no está en el carrito';
export const OUT_OF_STOCK = 'No hay stock suficiente';
export const COUPON_INVALID = 'El cupón no es válido';
export const COUPON_ALREADY_APPLIED = 'El cupón ya está aplicado en esta compra';
export const COUPON_NEEDS_ITEMS = 'Agregá un producto antes de aplicar el cupón';

/** What the client receives. lineTotalCents and totalCents are computed here, never stored or trusted. */
export interface PublicCartItem {
  id: string;
  quantity: number;
  lineTotalCents: number;
  product: PublicProduct;
}

export interface PublicCart {
  items: PublicCartItem[];
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  /** Null until a coupon is applied. A purchase accepts only one. */
  coupon: { code: string } | null;
}

export interface CartService {
  getCart(userId: string): Promise<PublicCart>;
  /** Adds quantity to the product (id or slug). Merges with an existing line. */
  addItem(userId: string, productIdOrSlug: string, quantity: number): Promise<PublicCart>;
  setQuantity(userId: string, itemId: string, quantity: number): Promise<PublicCart>;
  removeItem(userId: string, itemId: string): Promise<PublicCart>;
  /** Applies the code once. A second code on the same purchase is rejected. */
  applyCoupon(userId: string, code: string): Promise<PublicCart>;
}

const EMPTY_CART: PublicCart = {
  items: [],
  subtotalCents: 0,
  discountCents: 0,
  totalCents: 0,
  coupon: null,
};

function lineTotalCents(priceCents: number, quantity: number): number {
  const total = priceCents * quantity;
  if (!Number.isSafeInteger(total)) throw new HttpError(400, 'La cantidad no es válida');
  return total;
}

function discountCents(subtotalCents: number, percentOff: number): number {
  const discount = Math.floor((subtotalCents * percentOff) / 100);
  if (!Number.isSafeInteger(discount) || discount < 0 || discount > subtotalCents) {
    throw new HttpError(400, 'La cantidad no es válida');
  }
  return discount;
}

export function createCartService(
  carts: CartRepository,
  products: ProductRepository,
  coupons: CouponRepository,
): CartService {
  async function present(userId: string): Promise<PublicCart> {
    const cart = await carts.findByUserId(userId);
    if (!cart || cart.items.length === 0) return { ...EMPTY_CART, items: [] };

    const items: PublicCartItem[] = [];
    let subtotalCents = 0;
    for (const item of cart.items) {
      const product = await products.findActiveByIdOrSlug(item.productId);
      if (!product) continue;
      const line = lineTotalCents(product.priceCents, item.quantity);
      subtotalCents += line;
      items.push({
        id: item.id,
        quantity: item.quantity,
        lineTotalCents: line,
        product: toPublicProduct(product),
      });
    }
    if (!Number.isSafeInteger(subtotalCents)) throw new HttpError(400, 'La cantidad no es válida');

    const coupon = cart.couponId ? await coupons.findActiveById(cart.couponId) : null;
    const applied = coupon ? discountCents(subtotalCents, coupon.percentOff) : 0;
    return {
      items,
      subtotalCents,
      discountCents: applied,
      totalCents: subtotalCents - applied,
      coupon: coupon ? { code: coupon.code } : null,
    };
  }

  return {
    getCart(userId) {
      return present(userId);
    },

    async addItem(userId, productIdOrSlug, quantity) {
      const product = await products.findActiveByIdOrSlug(productIdOrSlug);
      if (!product) throw new HttpError(404, PRODUCT_NOT_FOUND);
      const cart = await carts.getOrCreate(userId);
      const existing = await carts.findItemByProduct(cart.id, product.id);
      const nextQuantity = (existing?.quantity ?? 0) + quantity;
      if (nextQuantity > product.stock) throw new HttpError(409, OUT_OF_STOCK);
      if (existing) await carts.updateItemQuantity(existing.id, nextQuantity);
      else await carts.insertItem({ cartId: cart.id, productId: product.id, quantity: nextQuantity });
      return present(userId);
    },

    async setQuantity(userId, itemId, quantity) {
      const item = await carts.findItemForUser(userId, itemId);
      if (!item) throw new HttpError(404, CART_ITEM_NOT_FOUND);
      const product = await products.findActiveByIdOrSlug(item.productId);
      if (!product) throw new HttpError(404, PRODUCT_NOT_FOUND);
      if (quantity > product.stock) throw new HttpError(409, OUT_OF_STOCK);
      await carts.updateItemQuantity(item.id, quantity);
      return present(userId);
    },

    async removeItem(userId, itemId) {
      const item = await carts.findItemForUser(userId, itemId);
      if (!item) throw new HttpError(404, CART_ITEM_NOT_FOUND);
      await carts.deleteItem(item.id);
      const cart = await carts.findByUserId(userId);
      if (cart && cart.items.length === 0) await carts.clearCoupon(cart.id);
      return present(userId);
    },

    async applyCoupon(userId, code) {
      const cart = await carts.findByUserId(userId);
      if (!cart) throw new HttpError(400, COUPON_NEEDS_ITEMS);
      let hasProduct = false;
      for (const item of cart.items) {
        const product = await products.findActiveByIdOrSlug(item.productId);
        if (product) {
          hasProduct = true;
          break;
        }
      }
      if (!hasProduct) throw new HttpError(400, COUPON_NEEDS_ITEMS);
      if (cart.couponId) throw new HttpError(409, COUPON_ALREADY_APPLIED);
      const coupon = await coupons.findActiveByCode(code);
      if (!coupon) throw new HttpError(400, COUPON_INVALID);
      const applied = await carts.setCouponOnce(cart.id, coupon.id);
      if (!applied) throw new HttpError(409, COUPON_ALREADY_APPLIED);
      return present(userId);
    },
  };
}
