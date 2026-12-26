import { Router, type Request, type Response } from 'express';
import { healthResponseSchema, type HealthResponse } from '@mansapay/shared';
import { pingDb } from '../db/pool.js';
import { pingCache } from '../cache/redis.js';

export const healthRouter = Router();

// A dependency that never answers (e.g. a deleted Redis host) must not hang
// /health - Render's health check would time out instead of seeing a 503.
export const HEALTH_CHECK_TIMEOUT_MS = 3000;

function withTimeout(promise: Promise<void>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('health check timed out')), HEALTH_CHECK_TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

healthRouter.get('/health', async (_req: Request, res: Response) => {
  const [dbResult, cacheResult] = await Promise.allSettled([
    withTimeout(pingDb()),
    withTimeout(pingCache()),
  ]);

  const db: HealthResponse['db'] = dbResult.status === 'fulfilled' ? 'ok' : 'error';
  const cache: HealthResponse['cache'] = cacheResult.status === 'fulfilled' ? 'ok' : 'error';
  const status: HealthResponse['status'] = db === 'ok' && cache === 'ok' ? 'ok' : 'error';

  const body = healthResponseSchema.parse({ status, db, cache });
  res.status(status === 'ok' ? 200 : 503).json(body);
});
