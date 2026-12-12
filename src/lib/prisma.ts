import { PrismaClient } from '@prisma/client';
import { getEnv } from '../config/env';

let client: PrismaClient | undefined;

/** Single PrismaClient instance, created on first use (does not connect until a query runs). */
export function getPrisma(): PrismaClient {
  if (!client) {
    client = new PrismaClient({ datasourceUrl: getEnv().DATABASE_URL });
  }
  return client;
}

/** Disconnects the client if it was ever created; never instantiates one. */
export async function disconnectPrisma(): Promise<void> {
  if (!client) return;
  const c = client;
  client = undefined;
  await c.$disconnect();
}
