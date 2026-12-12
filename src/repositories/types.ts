import type { ProductCategory } from '../lib/product-categories';
import type { ProductInput, ProductPatch } from '../lib/product-input';

export type Role = 'CUSTOMER' | 'ADMIN';
export type { ProductCategory } from '../lib/product-categories';
export type { ProductInput, ProductPatch } from '../lib/product-input';

/** Full user row. Contains the password hash: never send it in a response or write it to a log. */
export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  role: Role;
  createdAt: Date;
  updatedAt: Date;
}

/** Safe public view of a user (what responses and `req.user` contain). */
export interface AuthUser {
  id: string;
  email: string;
  role: Role;
}

export interface SessionRecord {
  id: string;
  tokenHash: string;
  userId: string;
  expiresAt: Date;
  createdAt: Date;
}

export interface SessionWithUser extends SessionRecord {
  user: UserRecord;
}

export interface UserRepository {
  /** Exact match: callers pass the email already normalized (trim + lowercase). */
  findByEmail(email: string): Promise<UserRecord | null>;
  findById(id: string): Promise<UserRecord | null>;
  /** Always creates a CUSTOMER. Throws EmailAlreadyExistsError if the email is taken. */
  create(data: { email: string; passwordHash: string }): Promise<UserRecord>;
  /** Deletes the user and, in cascade, their sessions. No-op if it does not exist. */
  deleteById(id: string): Promise<void>;
}

export interface SessionRepository {
  create(data: { tokenHash: string; userId: string; expiresAt: Date }): Promise<SessionRecord>;
  findByTokenHash(tokenHash: string): Promise<SessionWithUser | null>;
  /** Idempotent: no error if the session does not exist. */
  deleteByTokenHash(tokenHash: string): Promise<void>;
  deleteExpiredByUserId(userId: string, now: Date): Promise<void>;
  /**
   * Keeps the `keep` most recent unexpired sessions of the user (newest by createdAt) and deletes
   * the older ones.
   */
  deleteOldestByUserId(userId: string, keep: number, now: Date): Promise<void>;
}

/**
 * Product row as the repositories return it. isActive is internal: never send it in a public
 * response. The DB column searchText (normalized name + description) is never returned.
 */
export interface ProductRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  priceCents: number;
  stock: number;
  imageUrl: string;
  category: ProductCategory;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type ProductSort = 'newest' | 'price_asc' | 'price_desc' | 'name_asc';

/** Filters for the public catalog. Values are already validated; only active products are listed. */
export interface ProductListFilters {
  /**
   * Substring of name or description, ignoring case and accents. Repositories apply toSearchTerm
   * (src/lib/search-text.ts): normalized like searchText, with %, _ and backslash removed. If nothing is
   * left, no product matches. No wildcards or regex.
   */
  q?: string;
  category?: ProductCategory;
  minPriceCents?: number;
  maxPriceCents?: number;
  /** true: only stock > 0. */
  inStock?: boolean;
  sort: ProductSort;
  skip: number;
  take: number;
}

/**
 * Every product write goes through createIfMissing or update of this repository: they validate
 * the data (src/lib/product-input.ts) and keep the internal searchText column in sync with name
 * and description. Do not write products any other way (no direct prisma.product.update/create,
 * no raw SQL), or the search would work on stale text.
 */
export interface ProductRepository {
  /** Page of active products matching the filters, plus the total count of matches. */
  listActive(filters: ProductListFilters): Promise<{ items: ProductRecord[]; total: number }>;
  /**
   * Active product whose id equals the value or, if there is none, whose slug equals it (exact
   * match; the id wins), or null.
   */
  findActiveByIdOrSlug(idOrSlug: string): Promise<ProductRecord | null>;
  /** Number of active products per category (categories without products are omitted). */
  countActiveByCategory(): Promise<Partial<Record<ProductCategory, number>>>;
  /**
   * Creates the product if no product has that slug; an existing one is returned untouched.
   * Validates the data first and throws InvalidProductError if it breaks the product rules.
   */
  createIfMissing(data: ProductInput): Promise<ProductRecord>;
  /**
   * The only way to edit a product (active or not). Applies a partial patch of the editable fields
   * (name, description, priceCents, stock, imageUrl, category, isActive), validated with the same
   * rules as createIfMissing. The slug is fixed after creation: a patch with slug (or any other
   * unknown key) throws InvalidProductError with field "unknownField". searchText is recomputed
   * whenever name or description changes. Returns the updated product, or null if no product has that id.
   * Throws InvalidProductError (invalid field).
   */
  update(id: string, patch: ProductPatch): Promise<ProductRecord | null>;
  /**
   * Stock-only write used when an order is paid: subtracts quantity (an integer >= 1) only if the
   * product (active or not) still has stock >= quantity, in a single conditional update, so stock
   * never goes negative under concurrent payments. Returns false (and changes nothing) otherwise.
   * name and description are untouched, so searchText stays in sync.
   */
  decrementStock(productId: string, quantity: number): Promise<boolean>;
}

export interface CartItemRecord {
  id: string;
  cartId: string;
  productId: string;
  quantity: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CartRecord {
  id: string;
  userId: string;
  /** Set once per purchase. Null until the customer applies a coupon. */
  couponId: string | null;
  items: CartItemRecord[];
}

export interface CouponRecord {
  id: string;
  code: string;
  percentOff: number;
  isActive: boolean;
}

export interface CouponRepository {
  findActiveByCode(code: string): Promise<CouponRecord | null>;
  findActiveById(id: string): Promise<CouponRecord | null>;
  /** Creates the coupon when that code is missing. An existing code is returned untouched. */
  createIfMissing(data: { code: string; percentOff: number }): Promise<CouponRecord>;
}

export interface CartRepository {
  /** The user's cart and its items (oldest first), or null when they have never added anything. */
  findByUserId(userId: string): Promise<CartRecord | null>;
  /** Creates the cart when the user does not have one. One cart per user. */
  getOrCreate(userId: string): Promise<{ id: string; userId: string }>;
  /** Item only if it belongs to this user's cart. */
  findItemForUser(userId: string, itemId: string): Promise<CartItemRecord | null>;
  findItemByProduct(cartId: string, productId: string): Promise<CartItemRecord | null>;
  insertItem(data: { cartId: string; productId: string; quantity: number }): Promise<CartItemRecord>;
  updateItemQuantity(itemId: string, quantity: number): Promise<CartItemRecord>;
  /** Idempotent: no error if the item does not exist. */
  deleteItem(itemId: string): Promise<void>;
  /**
   * Attaches the coupon only when the cart has none. Returns false if this purchase already
   * has a coupon, so a second apply cannot stack.
   */
  setCouponOnce(cartId: string, couponId: string): Promise<boolean>;
  clearCoupon(cartId: string): Promise<void>;
  /** Removes every item of the user's cart and its coupon. No-op if the user has no cart. */
  clearForUser(userId: string): Promise<void>;
}

/** Editable fields of a shipping address, already validated and trimmed. Empty optionals are null. */
export interface ShippingAddressInput {
  recipientName: string;
  phone: string;
  /** Street and number. */
  street: string;
  apartment: string | null;
  city: string;
  province: string;
  /** Uppercase CPA ("C1425ABC") or 4 digits. */
  postalCode: string;
  notes: string | null;
}

export interface ShippingAddressRecord extends ShippingAddressInput {
  id: string;
  userId: string;
  createdAt: Date;
  updatedAt: Date;
}

/** Every method is scoped to one user: callers pass the id from the session, never from input. */
export interface ShippingAddressRepository {
  /** The user's address, or null if they never saved one. Checkout reads it from here. */
  findByUserId(userId: string): Promise<ShippingAddressRecord | null>;
  /** Creates the user's address or replaces every field of the existing one. */
  upsertForUser(userId: string, data: ShippingAddressInput): Promise<ShippingAddressRecord>;
}

/** Review row as stored. Internal: public responses never include userId (see review.service.ts). */
export interface ReviewRecord {
  id: string;
  productId: string;
  userId: string;
  body: string;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Review plus its author's email, only so the service can derive the public alias.
 * Never send authorEmail (nor userId) in a response.
 */
export interface ReviewWithAuthor extends ReviewRecord {
  authorEmail: string;
}

export interface ReviewRepository {
  /** Page of the product's reviews, newest first (ties broken by id), plus the total count. */
  listByProduct(
    productId: string,
    page: { skip: number; take: number },
  ): Promise<{ items: ReviewWithAuthor[]; total: number }>;
  /**
   * Creates the review. userId comes from the session and productId from an active product already
   * resolved by the caller. Throws ReviewAlreadyExistsError if the user already reviewed the product.
   */
  create(data: { productId: string; userId: string; body: string }): Promise<ReviewWithAuthor>;
}

export type OrderStatus = 'PENDING_PAYMENT' | 'PAID';

/** Copy of a product line at checkout time. */
export interface OrderItemRecord {
  id: string;
  orderId: string;
  productId: string;
  productName: string;
  productSlug: string;
  unitPriceCents: number;
  quantity: number;
  lineTotalCents: number;
}

/**
 * Order row with its items. userId, mpPreferenceId, mpPaymentId and stockShortage are internal:
 * the customer view (toPublicOrder in order.service.ts) never includes them.
 */
export interface OrderRecord {
  id: string;
  userId: string;
  status: OrderStatus;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  couponCode: string | null;
  currency: string;
  /** Copy of the profile address at checkout time. */
  shippingAddress: ShippingAddressInput;
  mpPreferenceId: string | null;
  mpPaymentId: string | null;
  paidAt: Date | null;
  stockShortage: boolean;
  createdAt: Date;
  updatedAt: Date;
  items: OrderItemRecord[];
}

/** Everything is computed by the server (cart.service totals + the profile address). */
export interface NewOrderInput {
  userId: string;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  couponCode: string | null;
  shippingAddress: ShippingAddressInput;
  items: Omit<OrderItemRecord, 'id' | 'orderId'>[];
}

export interface OrderRepository {
  /** Creates the order (PENDING_PAYMENT, currency ARS) and its items atomically. */
  create(data: NewOrderInput): Promise<OrderRecord>;
  setPreferenceId(orderId: string, preferenceId: string): Promise<void>;
  /** Any order by id. Only for server-side payment confirmation, never for customer lookups. */
  findById(id: string): Promise<OrderRecord | null>;
  /** The order only if it belongs to userId (from the session); null otherwise. */
  findByIdForUser(userId: string, id: string): Promise<OrderRecord | null>;
  /** Page of the user's orders, newest first (ties broken by id), plus the total count. */
  listByUser(userId: string, page: { skip: number; take: number }): Promise<{ items: OrderRecord[]; total: number }>;
  /**
   * Atomic, idempotent PENDING_PAYMENT -> PAID transition. In one transaction: sets status, mpPaymentId
   * and paidAt only if the order is still PENDING_PAYMENT; discounts the stock of every item with
   * ProductRepository-style conditional updates (stockShortage = true if one cannot be discounted);
   * empties the user's cart and removes its coupon. Returns false and changes nothing if the order
   * does not exist, is not pending, or mpPaymentId already paid another order.
   */
  markPaid(data: { orderId: string; mpPaymentId: string; paidAt: Date }): Promise<boolean>;
}

export interface Repositories {
  users: UserRepository;
  sessions: SessionRepository;
  /**
   * Optional only so auth-only test setups that build { users, sessions } by hand keep compiling.
   * createPrismaRepositories() and createMemoryRepositories() always set it; if it is missing,
   * createApp() uses an empty in-memory catalog.
   */
  products?: ProductRepository;
  /**
   * Optional for the same reason as products. createApp() uses an empty in-memory cart when missing.
   */
  carts?: CartRepository;
  /** Optional for the same reason as carts. createApp() uses an empty in-memory list when missing. */
  coupons?: CouponRepository;
  /**
   * Optional for the same reason as carts. createApp() uses an empty in-memory store when missing.
   */
  shippingAddresses?: ShippingAddressRepository;
  /** Optional for the same reason as carts. createApp() uses an empty in-memory store when missing. */
  reviews?: ReviewRepository;
  /** Optional for the same reason as carts. createApp() uses an empty in-memory store when missing. */
  orders?: OrderRepository;
}
