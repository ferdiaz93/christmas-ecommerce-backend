import { randomUUID } from 'node:crypto';
import { validateProductInput, validateProductPatch } from '../../lib/product-input';
import { buildProductSearchText, toSearchTerm } from '../../lib/search-text';
import { EmailAlreadyExistsError, ReviewAlreadyExistsError } from '../errors';
import { SEED_COUPONS } from '../../data/seed-coupons';
import type {
  CartItemRecord,
  CartRecord,
  CartRepository,
  CouponRecord,
  CouponRepository,
  OrderRecord,
  OrderRepository,
  ProductCategory,
  ReviewRecord,
  ReviewRepository,
  ProductInput,
  ProductListFilters,
  ProductRecord,
  ProductRepository,
  ProductSort,
  Repositories,
  SessionRecord,
  SessionRepository,
  UserRecord,
  UserRepository,
} from '../types';

/**
 * In-memory repositories with the same rules as the Prisma ones (unique email, unique tokenHash,
 * session cascade on user delete). Each call returns an isolated store.
 *
 * Usage in tests:
 *   import { createApp } from '../src/app';
 *   import { createMemoryRepositories } from '../src/repositories/memory';
 *   const app = createApp({ repositories: createMemoryRepositories() });
 *
 * With the catalog preloaded (same products as prisma/seed.ts):
 *   import { SEED_PRODUCTS } from '../src/data/seed-products';
 *   const app = createApp({ repositories: createMemoryRepositories({ products: SEED_PRODUCTS }) });
 */
export interface MemoryStore {
  users: Map<string, UserRecord>;
  sessions: Map<string, SessionRecord>;
  /** Optional so stores built by hand as { users, sessions } keep working. */
  products?: Map<string, MemoryProductRow>;
  carts?: Map<string, { id: string; userId: string; couponId: string | null }>;
  cartItems?: Map<string, CartItemRecord>;
  coupons?: Map<string, CouponRecord>;
  orders?: Map<string, OrderRecord>;
  reviews?: Map<string, ReviewRecord>;
}

/**
 * Stored product: the record plus searchText, like the Postgres row. searchText is computed on
 * every write (createIfMissing, update, preload) and searched as stored; it is never returned.
 */
export type MemoryProductRow = ProductRecord & { searchText: string };

export interface MemoryRepositoriesOptions {
  /**
   * Products to preload, validated like any write (throws InvalidProductError if one is invalid).
   * They get increasing createdAt in array order, so the last one is the "newest".
   */
  products?: readonly ProductInput[];
}

const copy = <T extends object>(v: T): T => ({ ...v });

/** Public copy of a stored product, without searchText. */
function toRecord(row: MemoryProductRow): ProductRecord {
  const { searchText: _searchText, ...record } = row;
  return record;
}

export function createMemoryUserRepository(store: MemoryStore): UserRepository {
  return {
    async findByEmail(email) {
      for (const u of store.users.values()) if (u.email === email) return copy(u);
      return null;
    },
    async findById(id) {
      const u = store.users.get(id);
      return u ? copy(u) : null;
    },
    async create({ email, passwordHash }) {
      for (const u of store.users.values()) if (u.email === email) throw new EmailAlreadyExistsError();
      const now = new Date();
      const user: UserRecord = {
        id: randomUUID(),
        email,
        passwordHash,
        role: 'CUSTOMER',
        shippingStreet: null,
        shippingCity: null,
        shippingProvince: null,
        shippingPostalCode: null,
        createdAt: now,
        updatedAt: now,
      };
      store.users.set(user.id, user);
      return copy(user);
    },
    async deleteById(id) {
      store.users.delete(id);
      for (const [sid, s] of store.sessions) if (s.userId === id) store.sessions.delete(sid);
      const cartIds = new Set<string>();
      for (const [cid, cart] of store.carts ?? []) {
        if (cart.userId === id) {
          cartIds.add(cid);
          store.carts?.delete(cid);
        }
      }
      for (const [iid, item] of store.cartItems ?? []) {
        if (cartIds.has(item.cartId)) store.cartItems?.delete(iid);
      }
      for (const [oid, order] of store.orders ?? []) {
        if (order.userId === id) store.orders?.delete(oid);
      }
      for (const [rid, review] of store.reviews ?? []) {
        if (review.userId === id) store.reviews?.delete(rid);
      }
    },
    async updateShippingAddress(id, address) {
      const user = store.users.get(id);
      if (!user) return null;
      user.shippingStreet = address.street;
      user.shippingCity = address.city;
      user.shippingProvince = address.province;
      user.shippingPostalCode = address.postalCode;
      user.updatedAt = new Date();
      return copy(user);
    },
  };
}

export function createMemorySessionRepository(store: MemoryStore): SessionRepository {
  return {
    async create({ tokenHash, userId, expiresAt }) {
      if (!store.users.has(userId)) throw new Error('Foreign key violation: user does not exist');
      for (const s of store.sessions.values()) {
        if (s.tokenHash === tokenHash) throw new Error('Unique constraint violation: tokenHash');
      }
      const session: SessionRecord = { id: randomUUID(), tokenHash, userId, expiresAt, createdAt: new Date() };
      store.sessions.set(session.id, session);
      return copy(session);
    },
    async findByTokenHash(tokenHash) {
      for (const s of store.sessions.values()) {
        if (s.tokenHash !== tokenHash) continue;
        const user = store.users.get(s.userId);
        return user ? { ...copy(s), user: copy(user) } : null;
      }
      return null;
    },
    async deleteByTokenHash(tokenHash) {
      for (const [sid, s] of store.sessions) if (s.tokenHash === tokenHash) store.sessions.delete(sid);
    },
    async deleteExpiredByUserId(userId, now) {
      for (const [sid, s] of store.sessions) {
        if (s.userId === userId && s.expiresAt.getTime() <= now.getTime()) store.sessions.delete(sid);
      }
    },
    async deleteOldestByUserId(userId, keep, now) {
      // Newest first; reversing insertion order breaks createdAt ties in favor of the latest one.
      const active = [...store.sessions.values()]
        .filter((s) => s.userId === userId && s.expiresAt.getTime() > now.getTime())
        .reverse()
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      for (const s of active.slice(Math.max(keep, 0))) store.sessions.delete(s.id);
    },
  };
}

function compareProducts(sort: ProductSort): (a: MemoryProductRow, b: MemoryProductRow) => number {
  const byId = (a: MemoryProductRow, b: MemoryProductRow) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  switch (sort) {
    case 'price_asc':
      return (a, b) => a.priceCents - b.priceCents || byId(a, b);
    case 'price_desc':
      return (a, b) => b.priceCents - a.priceCents || byId(a, b);
    case 'name_asc':
      return (a, b) => a.name.localeCompare(b.name, 'es') || byId(a, b);
    case 'newest':
      return (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || byId(a, b);
  }
}

/** term: result of toSearchTerm (never empty here), or undefined without search. */
function matchesFilters(p: MemoryProductRow, f: ProductListFilters, term: string | undefined): boolean {
  if (!p.isActive) return false;
  // Plain substring search over the stored searchText, as Postgres does: no regex built from input.
  if (term !== undefined && !p.searchText.includes(term)) return false;
  if (f.category !== undefined && p.category !== f.category) return false;
  if (f.minPriceCents !== undefined && p.priceCents < f.minPriceCents) return false;
  if (f.maxPriceCents !== undefined && p.priceCents > f.maxPriceCents) return false;
  if (f.inStock === true && p.stock <= 0) return false;
  return true;
}

/** Same rules as the Prisma repository (unique slug, validation on write, only active products listed). */
export function createMemoryProductRepository(store: MemoryStore): ProductRepository {
  const products: Map<string, MemoryProductRow> = (store.products ??= new Map<string, MemoryProductRow>());
  return {
    async listActive(filters) {
      const term = filters.q === undefined ? undefined : toSearchTerm(filters.q);
      // A q made only of removed characters (e.g. "%") searches for nothing: no results.
      if (term === '') return { items: [], total: 0 };
      const matches = [...products.values()].filter((p) => matchesFilters(p, filters, term));
      matches.sort(compareProducts(filters.sort));
      const items = matches.slice(filters.skip, filters.skip + filters.take).map(toRecord);
      return { items, total: matches.length };
    },
    async findActiveByIdOrSlug(idOrSlug) {
      // The id wins over a slug, as in the Prisma repository.
      const byId = products.get(idOrSlug);
      if (byId?.isActive) return toRecord(byId);
      for (const p of products.values()) if (p.isActive && p.slug === idOrSlug) return toRecord(p);
      return null;
    },
    async countActiveByCategory() {
      const counts: Partial<Record<ProductCategory, number>> = {};
      for (const p of products.values()) {
        if (p.isActive) counts[p.category] = (counts[p.category] ?? 0) + 1;
      }
      return counts;
    },
    async createIfMissing(data) {
      const valid = validateProductInput(data);
      for (const p of products.values()) if (p.slug === valid.slug) return toRecord(p);
      // Strictly increasing createdAt so "newest" follows insertion order, as with the seed in Postgres.
      let last = 0;
      for (const p of products.values()) last = Math.max(last, p.createdAt.getTime());
      const createdAt = new Date(Math.max(Date.now(), last + 1));
      const searchText = buildProductSearchText(valid.name, valid.description);
      const product: MemoryProductRow = { id: randomUUID(), ...valid, searchText, createdAt, updatedAt: createdAt };
      products.set(product.id, product);
      return toRecord(product);
    },
    async update(id, patch) {
      const valid = validateProductPatch(patch);
      const current = products.get(id);
      if (!current) return null;
      if (Object.keys(valid).length === 0) return toRecord(current);
      const next: MemoryProductRow = { ...current, ...valid, updatedAt: new Date() };
      if (valid.name !== undefined || valid.description !== undefined) {
        next.searchText = buildProductSearchText(next.name, next.description);
      }
      products.set(id, next);
      return toRecord(next);
    },
  };
}

/**
 * Returns isolated in-memory repositories. Preloading is synchronous, so the result is ready to use.
 */
function itemCopy(item: CartItemRecord): CartItemRecord {
  return { ...item };
}

/** Same ownership rules as the Prisma repository: an item is visible only inside its user's cart. */
export function createMemoryCartRepository(store: MemoryStore): CartRepository {
  const carts = (store.carts ??= new Map());
  const cartItems = (store.cartItems ??= new Map());

  function itemsOf(cartId: string): CartItemRecord[] {
    return [...cartItems.values()]
      .filter((item) => item.cartId === cartId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : 1))
      .map(itemCopy);
  }

  return {
    async findByUserId(userId) {
      for (const cart of carts.values()) {
        if (cart.userId !== userId) continue;
        const record: CartRecord = {
          id: cart.id,
          userId: cart.userId,
          couponId: cart.couponId,
          items: itemsOf(cart.id),
        };
        return record;
      }
      return null;
    },

    async getOrCreate(userId) {
      if (!store.users.has(userId)) throw new Error('Foreign key violation: user does not exist');
      for (const cart of carts.values()) if (cart.userId === userId) return { id: cart.id, userId: cart.userId };
      const cart = { id: randomUUID(), userId, couponId: null as string | null };
      carts.set(cart.id, cart);
      return { id: cart.id, userId: cart.userId };
    },

    async findItemForUser(userId, itemId) {
      const item = cartItems.get(itemId);
      if (!item) return null;
      const cart = carts.get(item.cartId);
      if (!cart || cart.userId !== userId) return null;
      return itemCopy(item);
    },

    async findItemByProduct(cartId, productId) {
      for (const item of cartItems.values()) {
        if (item.cartId === cartId && item.productId === productId) return itemCopy(item);
      }
      return null;
    },

    async insertItem({ cartId, productId, quantity }) {
      if (!carts.has(cartId)) throw new Error('Foreign key violation: cart does not exist');
      for (const item of cartItems.values()) {
        if (item.cartId === cartId && item.productId === productId) {
          throw new Error('Unique constraint violation: cartId_productId');
        }
      }
      const now = new Date();
      const item: CartItemRecord = {
        id: randomUUID(),
        cartId,
        productId,
        quantity,
        createdAt: now,
        updatedAt: now,
      };
      cartItems.set(item.id, item);
      return itemCopy(item);
    },

    async updateItemQuantity(itemId, quantity) {
      const item = cartItems.get(itemId);
      if (!item) throw new Error('Cart item does not exist');
      item.quantity = quantity;
      item.updatedAt = new Date();
      return itemCopy(item);
    },

    async deleteItem(itemId) {
      cartItems.delete(itemId);
    },

    async clearItems(cartId) {
      for (const [itemId, item] of cartItems) {
        if (item.cartId === cartId) cartItems.delete(itemId);
      }
    },

    async setCouponOnce(cartId, couponId) {
      const cart = carts.get(cartId);
      if (!cart) throw new Error('Cart does not exist');
      if (cart.couponId !== null) return false;
      cart.couponId = couponId;
      return true;
    },

    async clearCoupon(cartId) {
      const cart = carts.get(cartId);
      if (cart) cart.couponId = null;
    },
  };
}

export function createMemoryCouponRepository(store: MemoryStore): CouponRepository {
  const coupons = (store.coupons ??= new Map());
  return {
    async findActiveByCode(code) {
      for (const coupon of coupons.values()) {
        if (coupon.isActive && coupon.code === code) return { ...coupon };
      }
      return null;
    },
    async findActiveById(id) {
      const coupon = coupons.get(id);
      return coupon && coupon.isActive ? { ...coupon } : null;
    },
    async createIfMissing({ code, percentOff }) {
      for (const coupon of coupons.values()) if (coupon.code === code) return { ...coupon };
      const coupon: CouponRecord = { id: randomUUID(), code, percentOff, isActive: true };
      coupons.set(coupon.id, coupon);
      return { ...coupon };
    },
  };
}

export function createMemoryOrderRepository(store: MemoryStore): OrderRepository {
  const orders = (store.orders ??= new Map());
  return {
    async listByUserId(userId) {
      return [...orders.values()]
        .filter((order) => order.userId === userId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1))
        .map(copyOrder);
    },
    async findByIdForUser(userId, orderId) {
      const order = orders.get(orderId);
      if (!order || order.userId !== userId) return null;
      return copyOrder(order);
    },
    async create(order) {
      if (!store.users.has(order.userId)) throw new Error('Foreign key violation: user does not exist');
      const id = randomUUID();
      const record: OrderRecord = {
        id,
        userId: order.userId,
        status: 'PENDING_PAYMENT',
        subtotalCents: order.subtotalCents,
        discountCents: order.discountCents,
        totalCents: order.totalCents,
        couponCode: order.couponCode,
        shippingAddress: { ...order.shippingAddress },
        createdAt: new Date(),
        items: order.items.map((item) => ({
          id: randomUUID(),
          orderId: id,
          productId: item.productId,
          productName: item.productName,
          quantity: item.quantity,
          unitPriceCents: item.unitPriceCents,
          lineTotalCents: item.lineTotalCents,
        })),
      };
      orders.set(id, record);
      return copyOrder(record);
    },
  };
}

export function createMemoryReviewRepository(store: MemoryStore): ReviewRepository {
  return {
    async listByProductId(productId, limit) {
      const reviews = [...(store.reviews?.values() ?? [])]
        .filter((review) => review.productId === productId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return reviews.slice(0, limit).map((review) => ({ ...review }));
    },

    async create({ userId, productId, body }) {
      const reviews = (store.reviews ??= new Map());
      for (const review of reviews.values()) {
        if (review.userId === userId && review.productId === productId) throw new ReviewAlreadyExistsError();
      }
      const record: ReviewRecord = {
        id: randomUUID(),
        userId,
        productId,
        body,
        createdAt: new Date(),
      };
      reviews.set(record.id, record);
      return { ...record };
    },
  };
}

function copyOrder(order: OrderRecord): OrderRecord {
  return {
    ...order,
    shippingAddress: { ...order.shippingAddress },
    items: order.items.map((item) => ({ ...item })),
  };
}

export function createMemoryRepositories(options: MemoryRepositoriesOptions = {}): Required<Repositories> {
  const store: MemoryStore = {
    users: new Map(),
    sessions: new Map(),
    products: new Map(),
    carts: new Map(),
    cartItems: new Map(),
    coupons: new Map(),
    orders: new Map(),
    reviews: new Map(),
  };
  const coupons = createMemoryCouponRepository(store);
  const repositories = {
    users: createMemoryUserRepository(store),
    sessions: createMemorySessionRepository(store),
    products: createMemoryProductRepository(store),
    carts: createMemoryCartRepository(store),
    coupons,
    orders: createMemoryOrderRepository(store),
    reviews: createMemoryReviewRepository(store),
  };
  preloadProducts(store, options.products ?? []);
  for (const coupon of SEED_COUPONS) {
    void coupons.createIfMissing(coupon);
  }
  return repositories;
}

function preloadProducts(store: MemoryStore, inputs: readonly ProductInput[]): void {
  const products: Map<string, MemoryProductRow> = (store.products ??= new Map<string, MemoryProductRow>());
  const base = Date.now() - inputs.length;
  inputs.forEach((input, index) => {
    const valid = validateProductInput(input);
    for (const p of products.values()) {
      if (p.slug === valid.slug) throw new Error(`Duplicate product slug in preload: ${valid.slug}`);
    }
    const id = randomUUID();
    const createdAt = new Date(base + index);
    const searchText = buildProductSearchText(valid.name, valid.description);
    products.set(id, { id, ...valid, searchText, createdAt, updatedAt: createdAt });
  });
}
