import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { getHttpEnv } from './config/env';
import { errorHandler } from './middlewares/error-handler';
import { notFound } from './middlewares/not-found';
import { router } from './routes';

export function createApp(): Express {
  const { CORS_ORIGIN } = getHttpEnv();
  const app = express();

  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({ origin: CORS_ORIGIN }));
  app.use(express.json({ limit: '100kb' }));

  app.use(router);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
