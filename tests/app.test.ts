import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';

const ALLOWED_ORIGIN = 'http://localhost:5173';
const DISALLOWED_ORIGIN = 'https://evil.example.com';

// Deterministic CORS configuration for the tests, independent of the developer's .env.
beforeAll(() => {
  process.env.CORS_ORIGIN = ALLOWED_ORIGIN;
  process.env.NODE_ENV = 'test';
});

function expectNoStackTrace(res: request.Response): void {
  expect(res.body).not.toHaveProperty('stack');
  expect(res.text).not.toMatch(/\n\s+at\s/);
  expect(res.text).not.toMatch(/\.ts:\d+/);
  expect(res.text).not.toMatch(/\.js:\d+/);
}

describe('GET /health', () => {
  it('returns 200 with status ok', async () => {
    const res = await request(createApp()).get('/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});

describe('security headers', () => {
  it('does not send the X-Powered-By header', async () => {
    const res = await request(createApp()).get('/health');

    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('sends helmet security headers such as X-Content-Type-Options nosniff', async () => {
    const res = await request(createApp()).get('/health');

    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});

describe('unknown routes', () => {
  it('returns 404 with a JSON error message and no stack trace', async () => {
    const res = await request(createApp()).get('/this-route-does-not-exist');

    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(typeof res.body.error).toBe('string');
    expect(res.body.error.length).toBeGreaterThan(0);
    expectNoStackTrace(res);
  });
});

describe('malformed JSON bodies', () => {
  it('returns 400 with a JSON error and no stack trace for an invalid JSON body', async () => {
    const res = await request(createApp())
      .post('/health')
      .set('Content-Type', 'application/json')
      .send('{"name": "broken",');

    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(typeof res.body.error).toBe('string');
    expectNoStackTrace(res);
  });
});

describe('oversized request bodies', () => {
  it('returns 413 with no stack trace when the body is larger than 100kb', async () => {
    const oversized = JSON.stringify({ payload: 'a'.repeat(101 * 1024) });

    const res = await request(createApp())
      .post('/health')
      .set('Content-Type', 'application/json')
      .send(oversized);

    expect(res.status).toBe(413);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expectNoStackTrace(res);
  });
});

describe('CORS', () => {
  it('sends access-control-allow-origin with the origin when the request comes from the allowed origin', async () => {
    const res = await request(createApp())
      .get('/health')
      .set('Origin', ALLOWED_ORIGIN);

    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
  });

  it('does not send access-control-allow-origin when the request comes from a disallowed origin', async () => {
    const res = await request(createApp())
      .get('/health')
      .set('Origin', DISALLOWED_ORIGIN);

    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
