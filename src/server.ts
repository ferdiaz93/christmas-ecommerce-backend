import { createApp } from './app';
import { getEnv } from './config/env';
import { disconnectPrisma } from './lib/prisma';

const env = getEnv(); // fails fast with a clear message if config is invalid
const app = createApp();

const server = app.listen(env.PORT, () => {
  console.log(`Server listening on port ${env.PORT}`);
});

let shuttingDown = false;

function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[shutdown] ${signal} received, closing server`);

  // Safety net: force exit if connections do not drain in time.
  const timer = setTimeout(() => process.exit(1), 10_000);
  timer.unref();

  server.close((closeErr) => {
    disconnectPrisma()
      .catch((e: unknown) => {
        console.error(`[shutdown] prisma disconnect failed: ${e instanceof Error ? e.name : 'UnknownError'}`);
      })
      .finally(() => process.exit(closeErr ? 1 : 0));
  });
  server.closeIdleConnections();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
