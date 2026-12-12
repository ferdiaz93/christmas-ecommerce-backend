import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { SEED_PRODUCTS } from '../src/data/seed-products';
import { createMemoryRepositories } from '../src/repositories/memory';

const EMAIL = 'resenas@example.com';
const OTHER_EMAIL = 'otra-resena@example.com';
const PASSWORD = 'Sup3rSecret!pw';
const PINE_SLUG = 'arbol-pino-nevado-180';

beforeAll(() => {
  delete process.env.COOKIE_SECURE;
  delete process.env.COOKIE_SAMESITE;
  process.env.CORS_ORIGIN = 'http://localhost:5173';
  process.env.NODE_ENV = 'test';
});

function setup() {
  const repositories = createMemoryRepositories({ products: SEED_PRODUCTS });
  const app = createApp({ repositories, authRateLimitMax: 1000 });
  return { app, repositories };
}

async function register(app: ReturnType<typeof createApp>, email: string) {
  const agent = request.agent(app);
  const res = await agent.post('/auth/register').send({ email, password: PASSWORD });
  expect(res.status).toBe(201);
  return agent;
}

describe('reviews', () => {
  it('shows an empty list to guests and rejects publishing', async () => {
    const { app } = setup();

    const listed = await request(app).get(`/products/${PINE_SLUG}/reviews`);
    expect(listed.status).toBe(200);
    expect(listed.body).toEqual({ reviews: [] });

    const published = await request(app).post(`/products/${PINE_SLUG}/reviews`).send({ text: 'Muy lindo' });
    expect(published.status).toBe(401);
    expect(published.body).toEqual({ error: 'No autenticado' });

    const missing = await request(app).get('/products/no-existe/reviews');
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: 'Producto no encontrado' });
  });

  it('publishes free text that another customer can read, and ignores a client author', async () => {
    const { app } = setup();
    const author = await register(app, EMAIL);
    const other = await register(app, OTHER_EMAIL);

    const empty = await author.post(`/products/${PINE_SLUG}/reviews`).send({ text: '   ' });
    expect(empty.status).toBe(400);
    expect(empty.body).toEqual({ error: 'Escribí una reseña' });

    const published = await author.post(`/products/${PINE_SLUG}/reviews`).send({
      text: '  Quedó hermoso en el living  ',
      userId: 'someone-else',
      productId: 'otro-producto',
    });
    expect(published.status).toBe(201);
    expect(published.body.review.text).toBe('Quedó hermoso en el living');
    expect(published.body.review.id).toEqual(expect.any(String));
    expect(published.body.review.createdAt).toEqual(expect.any(String));
    expect(published.body.review).not.toHaveProperty('userId');
    expect(published.body.review).not.toHaveProperty('email');

    const again = await author.post(`/products/${PINE_SLUG}/reviews`).send({ text: 'Otra opinión' });
    expect(again.status).toBe(409);
    expect(again.body).toEqual({ error: 'Ya publicaste una reseña de este producto' });

    const fromOther = await other.post(`/products/${PINE_SLUG}/reviews`).send({ text: 'Lo recomiendo' });
    expect(fromOther.status).toBe(201);

    const seenByOther = await other.get(`/products/${PINE_SLUG}/reviews`);
    expect(seenByOther.status).toBe(200);
    expect(seenByOther.body.reviews.map((review: { text: string }) => review.text)).toEqual([
      'Lo recomiendo',
      'Quedó hermoso en el living',
    ]);

    const seenByGuest = await request(app).get(`/products/${PINE_SLUG}/reviews`);
    expect(seenByGuest.body.reviews).toHaveLength(2);
    expect(JSON.stringify(seenByGuest.body)).not.toContain(EMAIL);
    expect(JSON.stringify(seenByGuest.body)).not.toContain('someone-else');
  });

  it('rejects a review of a product that is not in the catalog', async () => {
    const { app, repositories } = setup();
    const author = await register(app, EMAIL);
    const pine = await repositories.products.findActiveByIdOrSlug(PINE_SLUG);
    expect(pine).not.toBeNull();
    await repositories.products.update(pine?.id ?? '', { isActive: false });

    const published = await author.post(`/products/${PINE_SLUG}/reviews`).send({ text: 'Sigue ahí' });
    expect(published.status).toBe(404);
    expect(published.body).toEqual({ error: 'Producto no encontrado' });

    const listed = await request(app).get(`/products/${PINE_SLUG}/reviews`);
    expect(listed.status).toBe(404);
  });
});
