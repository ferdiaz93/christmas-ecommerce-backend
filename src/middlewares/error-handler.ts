import type { NextFunction, Request, Response } from 'express';
import { HttpError } from '../lib/http-error';

interface HttpLikeError {
  status?: unknown;
  statusCode?: unknown;
  type?: unknown;
  code?: unknown;
}

const CLIENT_ERROR_MESSAGES: Record<number, string> = {
  400: 'Solicitud inválida',
  401: 'No autenticado',
  403: 'Acceso denegado',
  404: 'Recurso no encontrado',
  413: 'El cuerpo de la solicitud es demasiado grande',
  405: 'Método no permitido',
  409: 'Conflicto con el estado actual del recurso',
  415: 'Tipo de contenido no soportado',
  429: 'Demasiadas solicitudes, intentá más tarde',
};

function clientStatus(e: HttpLikeError): number | undefined {
  for (const candidate of [e.status, e.statusCode]) {
    if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate >= 400 && candidate <= 499) {
      return candidate;
    }
  }
  return undefined;
}

export function errorHandler(err: unknown, req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) {
    next(err);
    return;
  }

  const e = (err !== null && typeof err === 'object' ? err : {}) as HttpLikeError;

  // Body-parser errors (malformed JSON, payload too large) are client errors.
  if (e.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'El cuerpo de la solicitud no es un JSON válido' });
    return;
  }
  if (e.type === 'entity.too.large') {
    res.status(413).json({ error: 'El cuerpo de la solicitud es demasiado grande' });
    return;
  }

  // Our own errors carry a message written to be shown to the user.
  if (err instanceof HttpError && clientStatus(err) !== undefined) {
    res.status(err.status).json({ error: err.publicMessage });
    return;
  }

  const status = clientStatus(e);
  if (status !== undefined) {
    res.status(status).json({ error: CLIENT_ERROR_MESSAGES[status] ?? 'Solicitud inválida' });
    return;
  }

  // Log only non-sensitive metadata. Never err.message (Prisma embeds query args and
  // connection details in it), nor the request body, headers or query string.
  const name = err instanceof Error ? err.name : 'UnknownError';
  const code = typeof e.code === 'string' || typeof e.code === 'number' ? ` code=${String(e.code)}` : '';
  const path = req.originalUrl.split('?')[0];
  console.error(`[error] ${name}${code} status=500 ${req.method} ${path}`);
  if (process.env.NODE_ENV !== 'production' && err instanceof Error && err.stack) {
    // Messages can be multiline (Prisma embeds query args); log only the "at ..." frames.
    const frames = err.stack
      .split('\n')
      .map((l) => l.trimStart())
      .filter((l) => l.startsWith('at '))
      .map((l) => `    ${l}`)
      .join('\n');
    if (frames) console.error(frames);
  }

  res.status(500).json({ error: 'Error interno del servidor' });
}
