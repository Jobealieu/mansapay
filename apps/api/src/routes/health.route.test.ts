import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { healthResponseSchema } from '@mansapay/shared';

vi.mock('../db/pool.js', () => ({
  pingDb: vi.fn(),
}));
vi.mock('../cache/redis.js', () => ({
  pingCache: vi.fn(),
}));

describe('GET /health', () => {
  it('returns a shape-valid ok response when db and cache are reachable', async () => {
    const { pingDb } = await import('../db/pool.js');
    const { pingCache } = await import('../cache/redis.js');
    vi.mocked(pingDb).mockResolvedValueOnce(undefined);
    vi.mocked(pingCache).mockResolvedValueOnce(undefined);

    const { createApp } = await import('../app.js');
    const res = await request(createApp()).get('/health');

    expect(res.status).toBe(200);
    const parsed = healthResponseSchema.parse(res.body);
    expect(parsed).toEqual({ status: 'ok', db: 'ok', cache: 'ok' });
  });

  it('returns a shape-valid error response when a dependency is unreachable', async () => {
    const { pingDb } = await import('../db/pool.js');
    const { pingCache } = await import('../cache/redis.js');
    vi.mocked(pingDb).mockRejectedValueOnce(new Error('connection refused'));
    vi.mocked(pingCache).mockResolvedValueOnce(undefined);

    const { createApp } = await import('../app.js');
    const res = await request(createApp()).get('/health');

    expect(res.status).toBe(503);
    const parsed = healthResponseSchema.parse(res.body);
    expect(parsed).toEqual({ status: 'error', db: 'error', cache: 'ok' });
  });

  it('returns 503 instead of hanging when a dependency never answers', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { pingDb } = await import('../db/pool.js');
      const { pingCache } = await import('../cache/redis.js');
      vi.mocked(pingDb).mockResolvedValueOnce(undefined);
      vi.mocked(pingCache).mockReturnValueOnce(new Promise<void>(() => {}));

      const { createApp } = await import('../app.js');
      const { HEALTH_CHECK_TIMEOUT_MS } = await import('./health.route.js');
      let res: request.Response | undefined;
      const pending = request(createApp())
        .get('/health')
        .then((r) => {
          res = r;
        });
      // Real socket I/O happens between ticks, so keep advancing the fake
      // clock until the response lands rather than jumping once up front.
      for (let i = 0; i < 100 && !res; i++) {
        await vi.advanceTimersByTimeAsync(HEALTH_CHECK_TIMEOUT_MS / 10);
        await new Promise((resolve) => setImmediate(resolve));
      }
      await pending;
      if (!res) throw new Error('no response');

      expect(res.status).toBe(503);
      expect(healthResponseSchema.parse(res.body)).toEqual({ status: 'error', db: 'ok', cache: 'error' });
    } finally {
      vi.useRealTimers();
    }
  });
});
