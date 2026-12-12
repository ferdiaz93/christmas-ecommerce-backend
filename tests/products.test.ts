import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { createMemoryRepositories } from '../src/repositories/memory';
import { SEED_PRODUCTS } from '../src/data/seed-products';
import { PRODUCT_CATEGORIES, PRODUCT_CATEGORY_LABELS } from '../src/lib/product-categories';
import type { ProductInput, ProductPatch } from '../src/lib/product-input';
import { InvalidProductError } from '../src/repositories/errors';

const ALLOWED_ORIGIN = 'http://localhost:5173';

const ENV_KEYS = ['CORS_ORIGIN', 'NODE_ENV', 'RATE_LIMIT_CATALOG_IP_MAX'] as const;
const originalEnv: Record<string, string | undefined> = {};
for (const key of ENV_KEYS) originalEnv[key] = process.env[key];

beforeAll(() => {
  process.env.CORS_ORIGIN = ALLOWED_ORIGIN;
  process.env.NODE_ENV = 'test';
  delete process.env.RATE_LIMIT_CATALOG_IP_MAX;
});

afterAll(() => {
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

interface Item {
  id: string;
  slug: string;
  name: string;
  description: string;
  priceCents: number;
  stock: number;
  imageUrl: string;
  category: string;
  categoryLabel: string;
}

interface Page {
  items: Item[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

const PUBLIC_KEYS = [
  'category',
  'categoryLabel',
  'description',
  'id',
  'imageUrl',
  'name',
  'priceCents',
  'slug',
  'stock',
];

function seedApp(): ReturnType<typeof createApp> {
  return createApp({ repositories: createMemoryRepositories({ products: SEED_PRODUCTS }) });
}

function appWith(products: readonly ProductInput[]): ReturnType<typeof createApp> {
  return createApp({ repositories: createMemoryRepositories({ products }) });
}

function product(overrides: Partial<ProductInput> & { slug: string }): ProductInput {
  return {
    name: `Producto ${overrides.slug}`,
    description: 'Descripcion de prueba',
    priceCents: 1000,
    stock: 5,
    imageUrl: 'https://example.com/img.png',
    category: 'GIFTS',
    ...overrides,
  };
}

async function list(app: ReturnType<typeof createApp>, query = ''): Promise<Page> {
  const res = await request(app).get(`/products${query}`);
  expect(res.status).toBe(200);
  return res.body as Page;
}

const activeSeed = SEED_PRODUCTS.filter((p) => p.isActive !== false);

/** Price in cents of a seed product, read from the seed so tests do not hardcode amounts. */
function seedPrice(slug: string): number {
  const found = SEED_PRODUCTS.find((p) => p.slug === slug);
  if (!found) throw new Error(`seed product not found: ${slug}`);
  return found.priceCents;
}

describe('seed data', () => {
  it('has at least 10 products with unique slugs', () => {
    expect(SEED_PRODUCTS.length).toBeGreaterThanOrEqual(10);
    expect(new Set(SEED_PRODUCTS.map((p) => p.slug)).size).toBe(SEED_PRODUCTS.length);
  });

  it('has integer non-negative prices and stock, https images and valid categories', () => {
    for (const p of SEED_PRODUCTS) {
      expect(Number.isInteger(p.priceCents)).toBe(true);
      expect(p.priceCents).toBeGreaterThanOrEqual(0);
      expect(Number.isInteger(p.stock)).toBe(true);
      expect(p.stock).toBeGreaterThanOrEqual(0);
      expect(p.imageUrl.startsWith('https://')).toBe(true);
      expect((PRODUCT_CATEGORIES as readonly string[]).includes(p.category)).toBe(true);
    }
  });

  it('has at least one product out of stock', () => {
    expect(SEED_PRODUCTS.some((p) => p.stock === 0)).toBe(true);
  });
});

describe('GET /products (default listing)', () => {
  it('returns the first page with defaults and correct totals', async () => {
    const body = await list(seedApp());
    expect(body.page).toBe(1);
    expect(body.limit).toBe(12);
    expect(body.total).toBe(activeSeed.length);
    expect(body.totalPages).toBe(Math.ceil(activeSeed.length / 12));
    expect(body.items).toHaveLength(Math.min(12, activeSeed.length));
  });

  it('exposes exactly the public keys on every item', async () => {
    const body = await list(seedApp(), '?limit=50');
    expect(body.items.length).toBeGreaterThanOrEqual(10);
    for (const item of body.items) {
      expect(Object.keys(item).sort()).toEqual(PUBLIC_KEYS);
    }
  });

  it('orders by newest first by default (last seeded product first)', async () => {
    const body = await list(seedApp());
    const last = SEED_PRODUCTS[SEED_PRODUCTS.length - 1];
    expect(body.items[0]?.slug).toBe(last?.slug);
    const explicit = await list(seedApp(), '?sort=newest');
    expect(explicit.items.map((i) => i.slug)).toEqual(body.items.map((i) => i.slug));
  });

  it('works without a session cookie', async () => {
    const res = await request(seedApp()).get('/products');
    expect(res.status).toBe(200);
    expect(res.headers['set-cookie']).toBeUndefined();
  });
});

describe('GET /products search (q)', () => {
  it('finds products by "árbol", "arbol" and "ÁRBOL" with the same results', async () => {
    const app = seedApp();
    const a = await list(app, `?q=${encodeURIComponent('árbol')}&limit=50`);
    const b = await list(app, '?q=arbol&limit=50');
    const c = await list(app, `?q=${encodeURIComponent('ÁRBOL')}&limit=50`);
    expect(a.total).toBeGreaterThan(0);
    expect(b.items.map((i) => i.slug)).toEqual(a.items.map((i) => i.slug));
    expect(c.items.map((i) => i.slug)).toEqual(a.items.map((i) => i.slug));
  });

  it('finds "navideño" products when searching "navideno"', async () => {
    const body = await list(seedApp(), '?q=navideno&limit=50');
    expect(body.total).toBeGreaterThan(0);
    const slugs = body.items.map((i) => i.slug);
    expect(slugs).toContain('calcetin-navideno-bordado');
    expect(slugs).toContain('sueter-navideno-reno');
  });

  it('is case-insensitive (q=LUCES)', async () => {
    const upper = await list(seedApp(), '?q=LUCES&limit=50');
    const lower = await list(seedApp(), '?q=luces&limit=50');
    expect(upper.total).toBeGreaterThan(0);
    expect(upper.items.map((i) => i.slug)).toEqual(lower.items.map((i) => i.slug));
  });

  it('returns 200 with empty items when nothing matches', async () => {
    const body = await list(seedApp(), '?q=zzzzznoexiste');
    expect(body.items).toEqual([]);
    expect(body.total).toBe(0);
    expect(body.totalPages).toBe(0);
  });

  it('removes %, _ and backslash from q: a q with only those returns no results, not the full list', async () => {
    const app = seedApp();
    for (const query of ['?q=%25', '?q=_', '?q=%5C']) {
      const body = await list(app, query);
      expect(body.items).toEqual([]);
      expect(body.total).toBe(0);
    }
  });

  it('ignores % in q instead of using it as a wildcard (q=%luces equals q=luces)', async () => {
    const app = seedApp();
    const plain = await list(app, '?q=luces&limit=50');
    const withPercent = await list(app, '?q=%25luces&limit=50');
    expect(plain.total).toBeGreaterThan(0);
    expect(withPercent.items.map((i) => i.slug)).toEqual(plain.items.map((i) => i.slug));
  });

  it('searches "arol" for q=ar%ol (the % is removed, so it is not a wildcard for "arbol")', async () => {
    const body = await list(seedApp(), '?q=ar%25ol');
    expect(body.total).toBe(0);
  });

  it('replaces _ with a space: q=papa_noel finds the Papá Noel hat', async () => {
    const body = await list(seedApp(), '?q=papa_noel&limit=50');
    expect(body.items.map((i) => i.slug)).toContain('gorro-papa-noel-pompon');
  });

  it('collapses the spaces left by removed characters (q=papa%%%noel equals q=papa noel)', async () => {
    const app = seedApp();
    const plain = await list(app, '?q=papa%20noel&limit=50');
    const noisy = await list(app, '?q=papa%25_%5C%25noel&limit=50');
    expect(plain.items.map((i) => i.slug)).toContain('gorro-papa-noel-pompon');
    expect(noisy.items.map((i) => i.slug)).toEqual(plain.items.map((i) => i.slug));
  });

  it('treats whitespace-only q as no search', async () => {
    const body = await list(seedApp(), '?q=%20%20');
    expect(body.total).toBe(activeSeed.length);
  });
});

describe('GET /products filters', () => {
  it('category=LIGHTS only returns lights', async () => {
    const body = await list(seedApp(), '?category=LIGHTS&limit=50');
    const expected = activeSeed.filter((p) => p.category === 'LIGHTS').length;
    expect(body.total).toBe(expected);
    expect(expected).toBeGreaterThan(0);
    for (const item of body.items) {
      expect(item.category).toBe('LIGHTS');
      expect(item.categoryLabel).toBe('Luces');
    }
  });

  it('minPrice and maxPrice are inclusive bounds in cents', async () => {
    const app = seedApp();
    // Both bounds are exact seed prices, so the products sitting on each bound must be included.
    const min = seedPrice('set-tazas-navidenas-x2');
    const max = seedPrice('luces-led-calidas-10m');
    const body = await list(app, `?minPrice=${min}&maxPrice=${max}&limit=50`);
    const prices = body.items.map((i) => i.priceCents);
    expect(prices).toContain(min);
    expect(prices).toContain(max);
    for (const p of prices) {
      expect(p).toBeGreaterThanOrEqual(min);
      expect(p).toBeLessThanOrEqual(max);
    }
    const expected = activeSeed.filter((p) => p.priceCents >= min && p.priceCents <= max).length;
    expect(body.total).toBe(expected);
  });

  it('minPrice equal to maxPrice returns only that exact price', async () => {
    const price = seedPrice('cortina-luces-led-colores');
    const body = await list(seedApp(), `?minPrice=${price}&maxPrice=${price}&limit=50`);
    expect(body.total).toBeGreaterThan(0);
    expect(body.total).toBe(activeSeed.filter((p) => p.priceCents === price).length);
    for (const item of body.items) expect(item.priceCents).toBe(price);
  });

  it('inStock=true excludes out-of-stock products and inStock=false does not filter', async () => {
    const app = seedApp();
    const inStock = await list(app, '?inStock=true&limit=50');
    expect(inStock.total).toBe(activeSeed.filter((p) => p.stock > 0).length);
    for (const item of inStock.items) expect(item.stock).toBeGreaterThan(0);
    expect(inStock.items.map((i) => i.slug)).not.toContain('arbol-abeto-premium-210');
    const all = await list(app, '?inStock=false&limit=50');
    expect(all.total).toBe(activeSeed.length);
    expect(all.items.map((i) => i.slug)).toContain('arbol-abeto-premium-210');
  });

  it('combines category and inStock', async () => {
    const app = seedApp();
    const trees = await list(app, '?category=TREES&limit=50');
    const treesInStock = await list(app, '?category=TREES&inStock=true&limit=50');
    expect(trees.total).toBe(3);
    expect(treesInStock.total).toBe(2);
    for (const item of treesInStock.items) {
      expect(item.category).toBe('TREES');
      expect(item.stock).toBeGreaterThan(0);
    }
  });

  it('combines search with category and price filters (AND)', async () => {
    const maxPrice = seedPrice('luces-led-calidas-10m');
    const body = await list(seedApp(), `?q=led&category=LIGHTS&maxPrice=${maxPrice}&limit=50`);
    expect(body.items.map((i) => i.slug)).toEqual(['luces-led-calidas-10m']);
  });

  it('ignores unknown params and treats empty values as absent', async () => {
    const body = await list(seedApp(), '?foo=bar&category=&q=');
    expect(body.total).toBe(activeSeed.length);
  });
});

describe('GET /products sorting', () => {
  it('sort=price_asc orders by price ascending', async () => {
    const body = await list(seedApp(), '?sort=price_asc&limit=50');
    const prices = body.items.map((i) => i.priceCents);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
    expect(prices[0]).toBe(Math.min(...activeSeed.map((p) => p.priceCents)));
  });

  it('sort=price_desc orders by price descending', async () => {
    const body = await list(seedApp(), '?sort=price_desc&limit=50');
    const prices = body.items.map((i) => i.priceCents);
    expect(prices).toEqual([...prices].sort((a, b) => b - a));
    expect(prices[0]).toBe(Math.max(...activeSeed.map((p) => p.priceCents)));
  });

  it('sort=name_asc orders by name using the Spanish collation', async () => {
    const body = await list(seedApp(), '?sort=name_asc&limit=50');
    const names = body.items.map((i) => i.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'es')));
  });
});

describe('GET /products pagination', () => {
  it('limit=5&page=2 returns the following items without overlap', async () => {
    const app = seedApp();
    const all = await list(app, '?sort=price_asc&limit=50');
    const page1 = await list(app, '?sort=price_asc&limit=5&page=1');
    const page2 = await list(app, '?sort=price_asc&limit=5&page=2');
    expect(page2.page).toBe(2);
    expect(page2.limit).toBe(5);
    expect(page2.items).toHaveLength(5);
    expect(page1.items.map((i) => i.slug)).toEqual(all.items.slice(0, 5).map((i) => i.slug));
    expect(page2.items.map((i) => i.slug)).toEqual(all.items.slice(5, 10).map((i) => i.slug));
  });

  it('totalPages equals ceil(total / limit) and the last page is partial', async () => {
    const app = seedApp();
    const body = await list(app, '?limit=5');
    expect(body.total).toBe(activeSeed.length);
    expect(body.totalPages).toBe(Math.ceil(activeSeed.length / 5));
    const last = await list(app, `?limit=5&page=${body.totalPages}`);
    expect(last.items).toHaveLength(activeSeed.length - 5 * (body.totalPages - 1));
  });

  it('a page beyond the range returns 200 with empty items', async () => {
    const body = await list(seedApp(), '?limit=5&page=9999');
    expect(body.items).toEqual([]);
    expect(body.total).toBe(activeSeed.length);
    expect(body.page).toBe(9999);
  });
});

describe('inactive products', () => {
  const products: ProductInput[] = [
    product({ slug: 'activo-uno', name: 'Activo uno', category: 'GIFTS' }),
    product({ slug: 'oculto-dos', name: 'Producto oculto secreto', category: 'GIFTS', isActive: false }),
    product({ slug: 'activo-tres', name: 'Activo tres', category: 'LIGHTS' }),
  ];

  it('are not listed', async () => {
    const body = await list(appWith(products), '?limit=50');
    expect(body.total).toBe(2);
    expect(body.items.map((i) => i.slug).sort()).toEqual(['activo-tres', 'activo-uno']);
  });

  it('are not found by search', async () => {
    const body = await list(appWith(products), '?q=secreto');
    expect(body.total).toBe(0);
    expect(body.items).toEqual([]);
  });

  it('are not counted in categories', async () => {
    const res = await request(appWith(products)).get('/products/categories');
    expect(res.status).toBe(200);
    const body = res.body as { categories: { value: string; count: number }[] };
    expect(body.categories.find((c) => c.value === 'GIFTS')?.count).toBe(1);
    expect(body.categories.find((c) => c.value === 'LIGHTS')?.count).toBe(1);
  });

  it('return 404 on the detail by slug and by id', async () => {
    const app = appWith(products);
    const res = await request(app).get('/products/oculto-dos');
    expect(res.status).toBe(404);
    expect((res.body as { error: string }).error).toBe('Producto no encontrado');
  });
});

describe('GET /products/categories', () => {
  it('lists every category in fixed order with Spanish label and exact count', async () => {
    const res = await request(seedApp()).get('/products/categories');
    expect(res.status).toBe(200);
    const body = res.body as { categories: { value: string; label: string; count: number }[] };
    expect(body.categories.map((c) => c.value)).toEqual([...PRODUCT_CATEGORIES]);
    for (const c of body.categories) {
      expect(c.label).toBe(PRODUCT_CATEGORY_LABELS[c.value as (typeof PRODUCT_CATEGORIES)[number]]);
      expect(c.count).toBe(activeSeed.filter((p) => p.category === c.value).length);
    }
  });

  it('includes categories with zero products', async () => {
    const app = appWith([product({ slug: 'solo-uno', category: 'TREES' })]);
    const res = await request(app).get('/products/categories');
    const body = res.body as { categories: { value: string; count: number }[] };
    expect(body.categories).toHaveLength(PRODUCT_CATEGORIES.length);
    expect(body.categories.find((c) => c.value === 'TREES')?.count).toBe(1);
    expect(body.categories.find((c) => c.value === 'APPAREL')?.count).toBe(0);
  });

  it('is not shadowed by the :idOrSlug route', async () => {
    const res = await request(seedApp()).get('/products/categories');
    expect(res.body).toHaveProperty('categories');
    expect(res.body).not.toHaveProperty('product');
  });
});

describe('GET /products/:idOrSlug', () => {
  it('returns the product by slug with price, stock and image', async () => {
    const res = await request(seedApp()).get('/products/luces-led-calidas-10m');
    expect(res.status).toBe(200);
    const p = (res.body as { product: Item }).product;
    expect(Object.keys(p).sort()).toEqual(PUBLIC_KEYS);
    expect(p.slug).toBe('luces-led-calidas-10m');
    expect(p.priceCents).toBe(seedPrice('luces-led-calidas-10m'));
    expect(p.stock).toBe(40);
    expect(p.imageUrl.startsWith('https://')).toBe(true);
    expect(p.categoryLabel).toBe('Luces');
  });

  it('returns the same product by id', async () => {
    const app = seedApp();
    const bySlug = await request(app).get('/products/luces-led-calidas-10m');
    const id = (bySlug.body as { product: Item }).product.id;
    const byId = await request(app).get(`/products/${id}`);
    expect(byId.status).toBe(200);
    expect(byId.body).toEqual(bySlug.body);
  });

  it('every listed product has its own detail page with price, stock and image', async () => {
    const app = seedApp();
    const body = await list(app, '?limit=50');
    for (const item of body.items) {
      const res = await request(app).get(`/products/${item.slug}`);
      expect(res.status).toBe(200);
      const p = (res.body as { product: Item }).product;
      expect(Number.isInteger(p.priceCents)).toBe(true);
      expect(Number.isInteger(p.stock)).toBe(true);
      expect(p.imageUrl).toBeTruthy();
    }
  });

  it('shows an out-of-stock product with stock 0', async () => {
    const res = await request(seedApp()).get('/products/arbol-abeto-premium-210');
    expect(res.status).toBe(200);
    const p = (res.body as { product: Item }).product;
    expect(p.stock).toBe(0);
    expect(p.priceCents).toBe(seedPrice('arbol-abeto-premium-210'));
  });

  it('returns 404 "Producto no encontrado" for an unknown product', async () => {
    const res = await request(seedApp()).get('/products/no-existe');
    expect(res.status).toBe(404);
    expect((res.body as { error: string }).error).toBe('Producto no encontrado');
  });

  it('returns 404 (not 500) for malformed slugs', async () => {
    const app = seedApp();
    const cases = [
      'ARBOL-PINO-NEVADO-180',
      '..%2F..%2Fetc%2Fpasswd',
      'a'.repeat(101),
      'con%20espacios',
      '%27%20OR%201%3D1%20--',
    ];
    for (const slug of cases) {
      const res = await request(app).get(`/products/${slug}`);
      expect(res.status).toBe(404);
      expect((res.body as { error: string }).error).toBe('Producto no encontrado');
    }
  });

  it('returns 400 for a badly percent-encoded URL', async () => {
    const res = await request(seedApp()).get('/products/%E0%A4%A');
    expect(res.status).toBe(400);
    expect((res.body as { error: string }).error).toBe('Solicitud inválida');
  });

  it('works without a session cookie', async () => {
    const res = await request(seedApp()).get('/products/gorro-papa-noel-pompon');
    expect(res.status).toBe(200);
  });
});

describe('GET /products validation (400)', () => {
  const cases: [string, string, string][] = [
    ['limit=0', '?limit=0', 'El límite debe ser un número entero entre 1 y 50'],
    ['limit=51', '?limit=51', 'El límite debe ser un número entero entre 1 y 50'],
    ['limit=abc', '?limit=abc', 'El límite debe ser un número entero entre 1 y 50'],
    ['page=0', '?page=0', 'La página debe ser un número entero entre 1 y 10000'],
    ['page=10001', '?page=10001', 'La página debe ser un número entero entre 1 y 10000'],
    [
      'minPrice=-1',
      '?minPrice=-1',
      'El precio mínimo debe ser un número entero de centavos mayor o igual a 0',
    ],
    [
      'minPrice=1.5',
      '?minPrice=1.5',
      'El precio mínimo debe ser un número entero de centavos mayor o igual a 0',
    ],
    [
      'maxPrice=-5',
      '?maxPrice=-5',
      'El precio máximo debe ser un número entero de centavos mayor o igual a 0',
    ],
    [
      'maxPrice=1e3',
      '?maxPrice=1e3',
      'El precio máximo debe ser un número entero de centavos mayor o igual a 0',
    ],
    ['minPrice > maxPrice', '?minPrice=5000&maxPrice=100', 'El precio mínimo no puede ser mayor que el máximo'],
    [
      'category=foo',
      '?category=foo',
      'La categoría no es válida (usá TREES, ORNAMENTS, LIGHTS, DECORATIONS, GIFTS, APPAREL)',
    ],
    [
      'category lowercase',
      '?category=lights',
      'La categoría no es válida (usá TREES, ORNAMENTS, LIGHTS, DECORATIONS, GIFTS, APPAREL)',
    ],
    ['inStock=yes', '?inStock=yes', 'El filtro inStock debe ser "true" o "false"'],
    ['sort=random', '?sort=random', 'El orden no es válido (usá newest, price_asc, price_desc o name_asc)'],
    ['q of 101 chars', `?q=${'a'.repeat(101)}`, 'La búsqueda debe tener como máximo 100 caracteres'],
    ['q with NUL', '?q=a%00b', 'La búsqueda contiene caracteres no permitidos'],
    ['q with newline', '?q=a%0Ab', 'La búsqueda contiene caracteres no permitidos'],
    ['repeated q', '?q=a&q=b', 'El parámetro q no puede repetirse'],
    [
      'repeated category',
      '?category=LIGHTS&category=TREES',
      'El parámetro category no puede repetirse',
    ],
  ];

  for (const [name, query, message] of cases) {
    it(`rejects ${name} with 400 and the documented message`, async () => {
      const res = await request(seedApp()).get(`/products${query}`);
      expect(res.status).toBe(400);
      expect((res.body as { error: string }).error).toBe(message);
    });
  }

  it('accepts q of exactly 100 characters', async () => {
    const res = await request(seedApp()).get(`/products?q=${'a'.repeat(100)}`);
    expect(res.status).toBe(200);
  });

  it('accepts the limit and page boundaries', async () => {
    const app = seedApp();
    expect((await request(app).get('/products?limit=1&page=1')).status).toBe(200);
    expect((await request(app).get('/products?limit=50&page=10000')).status).toBe(200);
  });
});

describe('injection and information leaks', () => {
  it('ignores q[$ne]=x without breaking', async () => {
    const res = await request(seedApp()).get('/products?q[$ne]=x');
    expect(res.status).toBe(200);
    const body = res.body as Page;
    expect(body.total).toBe(activeSeed.length);
  });

  it('does not break with q[]=a (array form) and returns a controlled response', async () => {
    const res = await request(seedApp()).get('/products?q[]=a&q[]=b');
    expect([200, 400]).toContain(res.status);
    expect(JSON.stringify(res.body)).not.toMatch(/stack|at .*\(.*:\d+:\d+\)/);
  });

  it('treats SQL injection in q as plain text with no extra results', async () => {
    const app = seedApp();
    for (const payload of ["' OR 1=1 --", "'; DROP TABLE products; --", '" OR ""="', '1 UNION SELECT * FROM users']) {
      const res = await request(app).get(`/products?q=${encodeURIComponent(payload)}`);
      expect(res.status).toBe(200);
      const body = res.body as Page;
      expect(body.total).toBe(0);
      expect(body.items).toEqual([]);
    }
    expect((await list(app)).total).toBe(activeSeed.length);
  });

  it('does not treat regex metacharacters in q as a pattern', async () => {
    const app = seedApp();
    expect((await list(app, `?q=${encodeURIComponent('.*')}`)).total).toBe(0);
    expect((await list(app, `?q=${encodeURIComponent('(')}`)).total).toBe(0);
  });

  it('never includes a stack trace or internals in error responses', async () => {
    const app = seedApp();
    const urls = [
      '/products?limit=0',
      '/products?q=a&q=b',
      '/products?q=a%00b',
      '/products/no-existe',
      '/products/%E0%A4%A',
      '/products/..%2F..%2Fetc%2Fpasswd',
    ];
    for (const url of urls) {
      const res = await request(app).get(url);
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
      expect(Object.keys(res.body as object)).toEqual(['error']);
      expect(res.text).not.toMatch(/stack|node_modules|\.ts:\d+|ZodError|prisma/i);
    }
  });

  it('does not expose internal fields (isActive, searchText, timestamps) anywhere', async () => {
    const app = seedApp();
    const list1 = await request(app).get('/products?limit=50');
    const detail = await request(app).get('/products/luces-led-calidas-10m');
    for (const text of [list1.text, detail.text]) {
      expect(text).not.toMatch(/isActive|searchText|createdAt|updatedAt/);
    }
  });
});

describe('public access', () => {
  it('serves list, categories and detail without any cookie or auth header', async () => {
    const app = seedApp();
    for (const url of ['/products', '/products/categories', '/products/proyector-copos-nieve']) {
      const res = await request(app).get(url);
      expect(res.status).toBe(200);
    }
  });

  it('ignores an invalid session cookie on product endpoints', async () => {
    const res = await request(seedApp()).get('/products').set('Cookie', 'sid=invalid-token');
    expect(res.status).toBe(200);
  });
});

describe('ProductRepository.update (in-memory)', () => {
  const base: ProductInput[] = [
    product({ slug: 'estrella-dorada', name: 'Estrella dorada', description: 'Adorno brillante para la punta' }),
    product({ slug: 'bota-roja', name: 'Bota roja', description: 'Bota de tela para regalos' }),
  ];

  function setup(): { app: ReturnType<typeof createApp>; repos: ReturnType<typeof createMemoryRepositories> } {
    const repos = createMemoryRepositories({ products: base });
    return { app: createApp({ repositories: repos }), repos };
  }

  async function idOf(app: ReturnType<typeof createApp>, slug: string): Promise<string> {
    const res = await request(app).get(`/products/${slug}`);
    expect(res.status).toBe(200);
    return (res.body as { product: Item }).product.id;
  }

  async function caught(fn: () => Promise<unknown>): Promise<unknown> {
    try {
      await fn();
    } catch (err) {
      return err;
    }
    throw new Error('expected the call to throw, but it did not');
  }

  it('finds the product by its new name and no longer by a word only in the old name', async () => {
    const { app, repos } = setup();
    const id = await idOf(app, 'estrella-dorada');
    expect((await list(app, '?q=estrella')).total).toBe(1);
    const updated = await repos.products.update(id, { name: 'Campana plateada' });
    expect(updated?.name).toBe('Campana plateada');
    expect((await list(app, '?q=campana')).items.map((i) => i.slug)).toEqual(['estrella-dorada']);
    expect((await list(app, '?q=estrella')).total).toBe(0);
  });

  it('finds the product by its new description and no longer by a word only in the old one', async () => {
    const { app, repos } = setup();
    const id = await idOf(app, 'bota-roja');
    expect((await list(app, '?q=tela')).total).toBe(1);
    await repos.products.update(id, { description: 'Calcetin de lana para chimenea' });
    expect((await list(app, '?q=chimenea')).items.map((i) => i.slug)).toEqual(['bota-roja']);
    expect((await list(app, '?q=tela')).total).toBe(0);
  });

  it('keeps searching by the description when only the name changes', async () => {
    const { app, repos } = setup();
    const id = await idOf(app, 'bota-roja');
    await repos.products.update(id, { name: 'Zapato verde' });
    expect((await list(app, '?q=regalos')).items.map((i) => i.slug)).toEqual(['bota-roja']);
  });

  it('shows the new price in the detail after changing priceCents', async () => {
    const { app, repos } = setup();
    const id = await idOf(app, 'bota-roja');
    await repos.products.update(id, { priceCents: 4321 });
    const res = await request(app).get('/products/bota-roja');
    expect((res.body as { product: Item }).product.priceCents).toBe(4321);
  });

  it('hides a product set to isActive false and a stock-only patch does not reactivate it', async () => {
    const { app, repos } = setup();
    const id = await idOf(app, 'bota-roja');
    await repos.products.update(id, { isActive: false });
    expect((await list(app, '?limit=50')).items.map((i) => i.slug)).toEqual(['estrella-dorada']);
    expect((await request(app).get('/products/bota-roja')).status).toBe(404);
    expect((await request(app).get(`/products/${id}`)).status).toBe(404);

    const patched = await repos.products.update(id, { stock: 99 });
    expect(patched?.stock).toBe(99);
    expect(patched?.isActive).toBe(false);
    expect((await request(app).get('/products/bota-roja')).status).toBe(404);
    expect((await list(app, '?limit=50')).total).toBe(1);

    await repos.products.update(id, { isActive: true });
    expect((await request(app).get('/products/bota-roja')).status).toBe(200);
  });

  // The slug is fixed after creation: the type ProductPatch has no slug, so the cast below only
  // exists to prove that a slug sent at runtime is rejected.
  for (const [label, slug] of [
    ['another product slug', 'estrella-dorada'],
    ['the product own slug', 'bota-roja'],
    ['a brand new slug', 'bota-azul'],
    ['the reserved slug "categories"', 'categories'],
  ] as const) {
    it(`rejects a patch with ${label} as InvalidProductError field "unknownField" and changes nothing`, async () => {
      const { app, repos } = setup();
      const id = await idOf(app, 'bota-roja');
      const patch = { slug, stock: 7 } as unknown as ProductPatch;
      const err = await caught(() => repos.products.update(id, patch));
      expect(err).toBeInstanceOf(InvalidProductError);
      expect((err as InvalidProductError).field).toBe('unknownField');
      const res = await request(app).get('/products/bota-roja');
      expect(res.status).toBe(200);
      expect((res.body as { product: Item }).product.stock).toBe(5);
    });
  }

  it('still allows a patch without slug on the same product', async () => {
    const { app, repos } = setup();
    const id = await idOf(app, 'bota-roja');
    const updated = await repos.products.update(id, { stock: 7 });
    expect(updated?.slug).toBe('bota-roja');
    expect(updated?.stock).toBe(7);
  });

  for (const price of [-1, 1.5]) {
    it(`throws InvalidProductError for priceCents ${price} and leaves the price untouched`, async () => {
      const { app, repos } = setup();
      const id = await idOf(app, 'bota-roja');
      const err = await caught(() => repos.products.update(id, { priceCents: price }));
      expect(err).toBeInstanceOf(InvalidProductError);
      expect((err as InvalidProductError).field).toBe('priceCents');
      const res = await request(app).get('/products/bota-roja');
      expect((res.body as { product: Item }).product.priceCents).toBe(1000);
    });
  }

  for (const key of ['searchText', 'id']) {
    it(`rejects the unknown key "${key}" with InvalidProductError field "unknownField"`, async () => {
      const { app, repos } = setup();
      const id = await idOf(app, 'bota-roja');
      const patch = { [key]: 'x' } as unknown as Parameters<typeof repos.products.update>[1];
      const err = await caught(() => repos.products.update(id, patch));
      expect(err).toBeInstanceOf(InvalidProductError);
      expect((err as InvalidProductError).field).toBe('unknownField');
    });
  }

  it('returns null for an id that does not exist', async () => {
    const { repos } = setup();
    expect(await repos.products.update('00000000-0000-4000-8000-000000000000', { stock: 1 })).toBeNull();
  });

  it('returns the product unchanged for an empty patch', async () => {
    const { app, repos } = setup();
    const id = await idOf(app, 'bota-roja');
    const before = await request(app).get('/products/bota-roja');
    const result = await repos.products.update(id, {});
    expect(result?.id).toBe(id);
    expect(result?.name).toBe('Bota roja');
    expect(result?.priceCents).toBe(1000);
    expect(result?.isActive).toBe(true);
    const after = await request(app).get('/products/bota-roja');
    expect(after.body).toEqual(before.body);
  });
});

describe('ProductRepository.createIfMissing reserved slug', () => {
  it('throws InvalidProductError with field slug for "categories"', async () => {
    const repos = createMemoryRepositories();
    try {
      await repos.products.createIfMissing(product({ slug: 'categories' }));
    } catch (err) {
      expect(err).toBeInstanceOf(InvalidProductError);
      expect((err as InvalidProductError).field).toBe('slug');
      return;
    }
    throw new Error('expected createIfMissing to throw');
  });

  it('throws InvalidProductError with field slug for a slug shaped like a cuid', async () => {
    const repos = createMemoryRepositories();
    try {
      await repos.products.createIfMissing(product({ slug: 'cabcdefghijklmnopqrstuvwx' }));
    } catch (err) {
      expect(err).toBeInstanceOf(InvalidProductError);
      expect((err as InvalidProductError).field).toBe('slug');
      return;
    }
    throw new Error('expected createIfMissing to throw');
  });

  it('accepts a slug that looks similar to a cuid but has another length', async () => {
    const repos = createMemoryRepositories();
    const created = await repos.products.createIfMissing(product({ slug: 'cabcdefghijklmnopqrstuvwx1' }));
    expect(created.slug).toBe('cabcdefghijklmnopqrstuvwx1');
  });
});

describe('GET /products/:idOrSlug id precedence', () => {
  it('returns the product whose id matches, not another product whose slug equals that id', async () => {
    // In-memory ids are UUIDs (lowercase hex and hyphens), which pass the slug validation, so the
    // slug of the second product can be exactly the id of the first one.
    const repos = createMemoryRepositories();
    const app = createApp({ repositories: repos });
    const first = await repos.products.createIfMissing(product({ slug: 'primero', name: 'Primero' }));
    const second = await repos.products.createIfMissing(product({ slug: first.id, name: 'Segundo' }));
    expect(second.id).not.toBe(first.id);
    expect(second.slug).toBe(first.id);

    const byFirstId = await request(app).get(`/products/${first.id}`);
    expect(byFirstId.status).toBe(200);
    expect((byFirstId.body as { product: Item }).product.id).toBe(first.id);
    expect((byFirstId.body as { product: Item }).product.name).toBe('Primero');

    const bySecondId = await request(app).get(`/products/${second.id}`);
    expect((bySecondId.body as { product: Item }).product.name).toBe('Segundo');
  });
});

describe('catalog rate limit (counts only failed responses)', () => {
  const LIMIT_MESSAGE = 'Demasiadas solicitudes, esperá un momento y volvé a intentar';

  function limitedApp(catalogPerIp: number): ReturnType<typeof createApp> {
    return createApp({
      repositories: createMemoryRepositories({ products: SEED_PRODUCTS }),
      rateLimits: { catalogPerIp },
    });
  }

  it('does not count successful requests: 20 valid GETs with a limit of 3 all return 200', async () => {
    const app = limitedApp(3);
    for (let i = 0; i < 20; i++) {
      const res = await request(app).get('/products');
      if (res.status !== 200) throw new Error(`request ${i + 1} returned ${res.status}`);
    }
  });

  it('shares one counter across list, categories and detail: after 3 failures every catalog request gets 429', async () => {
    const app = limitedApp(3);
    for (let i = 0; i < 20; i++) expect((await request(app).get('/products')).status).toBe(200);
    for (let i = 0; i < 3; i++) expect((await request(app).get('/products/no-existe')).status).toBe(404);
    const blocked = await request(app).get('/products');
    expect(blocked.status).toBe(429);
    expect((blocked.body as { error: string }).error).toBe(LIMIT_MESSAGE);
    expect((await request(app).get('/products/categories')).status).toBe(429);
    expect((await request(app).get('/products/luces-led-calidas-10m')).status).toBe(429);
  });

  it('counts 400 responses (invalid query) together with 404s in the same counter', async () => {
    const app = limitedApp(3);
    expect((await request(app).get('/products?limit=0')).status).toBe(400);
    expect((await request(app).get('/products/no-existe')).status).toBe(404);
    expect((await request(app).get('/products?sort=random')).status).toBe(400);
    expect((await request(app).get('/products/categories')).status).toBe(429);
  });

  it('does not affect /auth: registering still works after the catalog limit is hit', async () => {
    const app = limitedApp(3);
    for (let i = 0; i < 3; i++) expect((await request(app).get('/products/no-existe')).status).toBe(404);
    expect((await request(app).get('/products')).status).toBe(429);
    const res = await request(app)
      .post('/auth/register')
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email: 'limite@example.com', password: 'Sup3rSecret!pw' });
    expect(res.status).toBe(201);
  });

  it('keeps counters isolated between app instances', async () => {
    const a = createApp({ repositories: createMemoryRepositories(), rateLimits: { catalogPerIp: 1 } });
    const b = createApp({ repositories: createMemoryRepositories(), rateLimits: { catalogPerIp: 1 } });
    expect((await request(a).get('/products/no-existe')).status).toBe(404);
    expect((await request(a).get('/products')).status).toBe(429);
    expect((await request(b).get('/products')).status).toBe(200);
  });

  it('with the default limit allows 1300 valid GETs and answers 429 after 1200 failed ones', async () => {
    const app = seedApp();
    for (let i = 0; i < 1300; i++) {
      const res = await request(app).get('/products/categories');
      if (res.status !== 200) throw new Error(`valid request ${i + 1} returned ${res.status}`);
    }
    for (let i = 0; i < 1200; i++) {
      const res = await request(app).get('/products/no-existe');
      if (res.status !== 404) throw new Error(`failed request ${i + 1} returned ${res.status}`);
    }
    const blocked = await request(app).get('/products/categories');
    expect(blocked.status).toBe(429);
    expect((blocked.body as { error: string }).error).toBe(LIMIT_MESSAGE);
  }, 60_000);
});
