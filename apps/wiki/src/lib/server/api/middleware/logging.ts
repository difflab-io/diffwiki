import { createLibLogger } from '@diffwiki/tsutils/logx';
import type { Context, Next } from 'hono';
import type { ApiEnv } from '../types';

// api -------------------------------------------------------------------------

const log = createLibLogger('diffwiki', 'api');

/** Emit structured timing and status logs for every `/api/*` request. */
export async function loggingMiddleware(c: Context<ApiEnv>, next: Next): Promise<void> {
  const startedAt = performance.now();
  try {
    await next();
  } finally {
    const durationMs = Math.round(performance.now() - startedAt);
    log.debug('http api request', {
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs,
    });
  }
}
