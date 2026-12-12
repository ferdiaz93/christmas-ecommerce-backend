import { randomUUID } from 'node:crypto';
import { validateProductInput } from '../../lib/product-input';
import { buildProductSearchText, normalizeSearchText } from '../../lib/search-text';
import { EmailAlreadyExistsError } from '../errors';
import type {
  ProductCategory,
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
  products?: Map<string, ProductRecord>;
}

export interface MemoryRepositoriesOptions {
  /**
   * Products to preload, validated like any write (throws InvalidProductError if one is invalid).
   * They get increasing createdAt in array order, so the last one is the "newest".
   */
  products?: readonly ProductInput[];
}

const copy = <T extends object>(v: T): T => ({ ...v });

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
        createdAt: now,
        updatedAt: now,
      };
      store.users.set(user.id, user);
      return copy(user);
    },
    async deleteById(id) {
      store.users.delete(id);
      for (const [sid, s] of store.sessions) if (s.userId === id) store.sessions.delete(sid);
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

function compareProducts(sort: ProductSort): (a: ProductRecord, b: ProductRecord) => number {
  const byId = (a: ProductRecord, b: ProductRecord) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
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

function matchesFilters(p: ProductRecord, f: ProductListFilters): boolean {
  if (!p.isActive) return false;
  if (f.q !== undefined) {
    // Plain substring search over the same normalized text as Product.searchText in Postgres
    // (case- and accent-insensitive): no regex built from input. Computed from the record so that
    // stores built by hand stay consistent.
    if (!buildProductSearchText(p.name, p.description).includes(normalizeSearchText(f.q))) return false;
  }
  if (f.category !== undefined && p.category !== f.category) return false;
  if (f.minPriceCents !== undefined && p.priceCents < f.minPriceCents) return false;
  if (f.maxPriceCents !== undefined && p.priceCents > f.maxPriceCents) return false;
  if (f.inStock === true && p.stock <= 0) return false;
  return true;
}

/** Same rules as the Prisma repository (unique slug, validation on write, only active products listed). */
export function createMemoryProductRepository(store: MemoryStore): ProductRepository {
  const products: Map<string, ProductRecord> = (store.products ??= new Map<string, ProductRecord>());
  return {
    async listActive(filters) {
      const matches = [...products.values()].filter((p) => matchesFilters(p, filters));
      matches.sort(compareProducts(filters.sort));
      const items = matches.slice(filters.skip, filters.skip + filters.take).map(copy);
      return { items, total: matches.length };
    },
    async findActiveByIdOrSlug(idOrSlug) {
      for (const p of products.values()) {
        if (p.isActive && (p.id === idOrSlug || p.slug === idOrSlug)) return copy(p);
      }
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
      for (const p of products.values()) if (p.slug === valid.slug) return copy(p);
      // Strictly increasing createdAt so "newest" follows insertion order, as with the seed in Postgres.
      let last = 0;
      for (const p of products.values()) last = Math.max(last, p.createdAt.getTime());
      const createdAt = new Date(Math.max(Date.now(), last + 1));
      const product: ProductRecord = { id: randomUUID(), ...valid, createdAt, updatedAt: createdAt };
      products.set(product.id, product);
      return copy(product);
    },
  };
}

/**
 * Returns isolated in-memory repositories. Preloading is synchronous, so the result is ready to use.
 */
export function createMemoryRepositories(options: MemoryRepositoriesOptions = {}): Required<Repositories> {
  const store: MemoryStore = { users: new Map(), sessions: new Map(), products: new Map() };
  const repositories = {
    users: createMemoryUserRepository(store),
    sessions: createMemorySessionRepository(store),
    products: createMemoryProductRepository(store),
  };
  preloadProducts(store, options.products ?? []);
  return repositories;
}

function preloadProducts(store: MemoryStore, inputs: readonly ProductInput[]): void {
  const products: Map<string, ProductRecord> = (store.products ??= new Map<string, ProductRecord>());
  const base = Date.now() - inputs.length;
  inputs.forEach((input, index) => {
    const valid = validateProductInput(input);
    for (const p of products.values()) {
      if (p.slug === valid.slug) throw new Error(`Duplicate product slug in preload: ${valid.slug}`);
    }
    const id = randomUUID();
    const createdAt = new Date(base + index);
    products.set(id, { id, ...valid, createdAt, updatedAt: createdAt });
  });
}
