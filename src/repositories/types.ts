import type { ProductCategory } from '../lib/product-categories';
import type { ProductInput } from '../lib/product-input';

export type Role = 'CUSTOMER' | 'ADMIN';
export type { ProductCategory } from '../lib/product-categories';
export type { ProductInput } from '../lib/product-input';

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
   * Substring of name or description, ignoring case and accents (both sides normalized with
   * normalizeSearchText from src/lib/search-text.ts). No wildcards or regex.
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

export interface ProductRepository {
  /** Page of active products matching the filters, plus the total count of matches. */
  listActive(filters: ProductListFilters): Promise<{ items: ProductRecord[]; total: number }>;
  /** Active product whose id or slug equals the value (exact match), or null. */
  findActiveByIdOrSlug(idOrSlug: string): Promise<ProductRecord | null>;
  /** Number of active products per category (categories without products are omitted). */
  countActiveByCategory(): Promise<Partial<Record<ProductCategory, number>>>;
  /**
   * Creates the product if no product has that slug; an existing one is returned untouched.
   * Validates the data first and throws InvalidProductError if it breaks the product rules.
   */
  createIfMissing(data: ProductInput): Promise<ProductRecord>;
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
}
