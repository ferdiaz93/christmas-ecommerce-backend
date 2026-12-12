import type { Request, Response } from 'express';
import { getHealthStatus } from '../services/health.service';

export function health(_req: Request, res: Response): void {
  res.status(200).json(getHealthStatus());
}
