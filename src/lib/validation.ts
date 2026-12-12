import type { z } from 'zod';
import { HttpError } from './http-error';

/**
 * Validates untrusted input with a zod schema. On failure throws a 400 HttpError whose message
 * is the first issue's (Spanish) message. Schemas must use custom messages that never echo the input.
 */
export function parseInput<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (!result.success) {
    const message = result.error.issues[0]?.message ?? 'Solicitud inválida';
    throw new HttpError(400, message);
  }
  return result.data;
}
