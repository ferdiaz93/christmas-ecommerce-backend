import type { ProductCategory } from '../lib/product-categories';
import type { ProductInput, ProductPatch } from '../lib/product-input';

export type Role = 'CUSTOMER' | 'ADMIN';
export type { ProductCategory } from '../lib/product-categories';
export type { ProductInput, ProductPatch } from '../lib/product-input';

/** Full user row. Contains the password hash: never send it in a response or write it to a log. */
export interface ShippingAddress {
  street: string;
  city: string;
  province: string;
  postalCode: string;
}

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  role: Role;
  /** All four are present, or all are null. */
  shippingStreet: string | null;
  shippingCity: string | null;
  shippingProvince: string | null;
  shippingPostalCode: string | null;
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
  /** Replaces the shipping address. Returns null when the user does not exist. */
  updateShippingAddress(id: string, address: ShippingAddress): Promise<UserRecord | null>;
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
  /** Removes every line of the cart. Used when those lines become an order. */
  clearItems(cartId: string): Promise<void>;
  /**
   * Attaches the coupon only when the cart has none. Returns false if this purchase already
   * has a coupon, so a second apply cannot stack.
   */
  setCouponOnce(cartId: string, couponId: string): Promise<boolean>;
  clearCoupon(cartId: string): Promise<void>;
}

export type OrderStatus = 'PENDING_PAYMENT' | 'PAID' | 'CANCELLED';

export interface OrderItemRecord {
  id: string;
  orderId: string;
  productId: string;
  productName: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
}

export interface OrderRecord {
  id: string;
  userId: string;
  status: OrderStatus;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  couponCode: string | null;
  shippingAddress: ShippingAddress;
  createdAt: Date;
  items: OrderItemRecord[];
}

/** Lines already priced by the service. The repository does not accept a status: it stores PENDING_PAYMENT. */
export interface NewOrder {
  userId: string;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  couponCode: string | null;
  shippingAddress: ShippingAddress;
  items: Array<{
    productId: string;
    productName: string;
    quantity: number;
    unitPriceCents: number;
    lineTotalCents: number;
  }>;
}

export interface OrderRepository {
  /** Newest first. Only rows for this user. */
  listByUserId(userId: string): Promise<OrderRecord[]>;
  /** The order only when it belongs to this user. */
  findByIdForUser(userId: string, orderId: string): Promise<OrderRecord | null>;
  create(order: NewOrder): Promise<OrderRecord>;
}

export interface ReviewRecord {
  id: string;
  userId: string;
  productId: string;
  body: string;
  createdAt: Date;
}

export interface NewReview {
  userId: string;
  productId: string;
  body: string;
}

export interface ReviewRepository {
  /** Newest first, at most `limit` rows. Does not include the author's email. */
  listByProductId(productId: string, limit: number): Promise<ReviewRecord[]>;
  /** Throws ReviewAlreadyExistsError when this user already reviewed this product. */
  create(review: NewReview): Promise<ReviewRecord>;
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
  /** Optional for the same reason as carts. createApp() uses an empty in-memory list when missing. */
  orders?: OrderRepository;
  /** Optional for the same reason as carts. createApp() uses an empty in-memory list when missing. */
  reviews?: ReviewRepository;
}
