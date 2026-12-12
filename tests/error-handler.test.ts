import express from 'express';
import request from 'supertest';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { errorHandler } from '../src/middlewares/error-handler';

// Deterministic configuration for the tests, independent of the developer's .env.
beforeAll(() => {
  process.env.CORS_ORIGIN = 'http://localhost:5173';
  process.env.NODE_ENV = 'test';
});

function expectNoStackTrace(res: request.Response): void {
  expect(res.body).not.toHaveProperty('stack');
  expect(res.text).not.toMatch(/\n\s+at\s/);
  expect(res.text).not.toMatch(/\.ts:\d+/);
  expect(res.text).not.toMatch(/\.js:\d+/);
}

/** Minimal Express app whose only route forwards the given error to the error handler. */
function appThrowing(err: unknown): express.Express {
  const app = express();
  app.get('/boom', (_req, _res, next) => next(err));
  app.use(errorHandler);
  return app;
}

function httpError(status: unknown, message = 'boom'): Error {
  return Object.assign(new Error(message), { status });
}

function httpErrorWithStatusCode(statusCode: unknown, message = 'boom'): Error {
  return Object.assign(new Error(message), { statusCode });
}

function loggedText(spy: ReturnType<typeof vi.spyOn>): string {
  return spy.mock.calls
    .map((args: unknown[]) => args.map((a: unknown) => String(a)).join(' '))
    .join('\n');
}

let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  // Silence and capture error logs so they do not pollute the test output.
  consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('error handler: client errors mapped to their status', () => {
  it('returns 415 with the unsupported media type message for an error with status 415', async () => {
    const res = await request(appThrowing(httpError(415))).get('/boom');

    expect(res.status).toBe(415);
    expect(res.body).toEqual({ error: 'Tipo de contenido no soportado' });
    expectNoStackTrace(res);
  });

  it('returns 401 with "No autenticado" for an error with status 401', async () => {
    const res = await request(appThrowing(httpError(401))).get('/boom');

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'No autenticado' });
    expectNoStackTrace(res);
  });

  it('returns 403 with "Acceso denegado" for an error with status 403', async () => {
    const res = await request(appThrowing(httpError(403))).get('/boom');

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'Acceso denegado' });
    expectNoStackTrace(res);
  });

  it('returns 404 with "Recurso no encontrado" for an error with status 404', async () => {
    const res = await request(appThrowing(httpError(404))).get('/boom');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Recurso no encontrado' });
    expectNoStackTrace(res);
  });

  it('returns 422 with the generic invalid request message when the error only has statusCode 422', async () => {
    const res = await request(appThrowing(httpErrorWithStatusCode(422))).get('/boom');

    expect(res.status).toBe(422);
    expect(res.body).toEqual({ error: 'Solicitud inválida' });
    expectNoStackTrace(res);
  });
});

describe('error handler: server errors and invalid statuses', () => {
  it('returns 500 with the generic message for an error with status 500', async () => {
    const res = await request(appThrowing(httpError(500))).get('/boom');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Error interno del servidor' });
    expectNoStackTrace(res);
  });

  it('returns 500 with the generic message for a plain error without any status', async () => {
    const res = await request(appThrowing(new Error('something broke'))).get('/boom');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Error interno del servidor' });
    expectNoStackTrace(res);
  });

  it('returns 500 when a thrown value is not an object', async () => {
    const res = await request(appThrowing('plain string error')).get('/boom');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Error interno del servidor' });
    expectNoStackTrace(res);
  });

  it.each([
    ['a string status "400"', '400'],
    ['a status below the 4xx range (399)', 399],
    ['a status above the 4xx range (600)', 600],
    ['a non-integer status (415.5)', 415.5],
  ])('returns 500 for an error with %s', async (_label, status) => {
    const res = await request(appThrowing(httpError(status))).get('/boom');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Error interno del servidor' });
    expectNoStackTrace(res);
  });
});

describe('error handler: sensitive data is never leaked', () => {
  const SENSITIVE_MESSAGE =
    'Invalid prisma.user.create() invocation: email foo@bar.com passwordHash $2b$10$abc';

  it('does not include the error message (email, hash, query) in the response body', async () => {
    const res = await request(appThrowing(new Error(SENSITIVE_MESSAGE))).get('/boom');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Error interno del servidor' });
    expect(res.text).not.toContain('foo@bar.com');
    expect(res.text).not.toContain('$2b$10$abc');
    expect(res.text).not.toContain('passwordHash');
    expect(res.text).not.toContain('prisma.user.create');
  });

  it('does not log the email or the password hash from the error message', async () => {
    await request(appThrowing(new Error(SENSITIVE_MESSAGE))).get('/boom');

    const logged = loggedText(consoleErrorSpy);
    expect(consoleErrorSpy).toHaveBeenCalled();
    expect(logged).not.toContain('foo@bar.com');
    expect(logged).not.toContain('$2b$10$abc');
    expect(logged).not.toContain('passwordHash');
  });

  it('logs the error code (code=P2002) for a Prisma-like error without logging its message', async () => {
    const prismaLike = Object.assign(new Error(SENSITIVE_MESSAGE), {
      name: 'PrismaClientKnownRequestError',
      code: 'P2002',
    });

    const res = await request(appThrowing(prismaLike)).get('/boom');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Error interno del servidor' });

    const logged = loggedText(consoleErrorSpy);
    expect(logged).toContain('code=P2002');
    expect(logged).not.toContain('foo@bar.com');
    expect(logged).not.toContain('$2b$10$abc');
  });
});

describe('error handler: responses never expose a stack trace', () => {
  it('has no stack trace in the body for an error that carries a real stack', async () => {
    const err = new Error('internal detail');
    expect(err.stack).toBeDefined();

    const res = await request(appThrowing(err)).get('/boom');

    expect(res.status).toBe(500);
    expect(res.body).not.toHaveProperty('stack');
    expect(res.text).not.toContain('internal detail');
    expectNoStackTrace(res);
  });

  it('has no stack trace in the body for a client error either', async () => {
    const err = httpError(404, 'not here');
    const res = await request(appThrowing(err)).get('/boom');

    expect(res.status).toBe(404);
    expect(res.text).not.toContain('not here');
    expectNoStackTrace(res);
  });
});

describe('error handler through the real app', () => {
  it('returns 415 (not 500) when the Content-Type charset is not supported by the body parser', async () => {
    const res = await request(createApp())
      .post('/health')
      .set('Content-Type', 'application/json; charset=foo')
      .send('{"name":"valid"}');

    expect(res.status).toBe(415);
    expect(res.body).toEqual({ error: 'Tipo de contenido no soportado' });
    expectNoStackTrace(res);
  });
});
