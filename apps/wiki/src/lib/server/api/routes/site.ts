import { Hono } from 'hono';
import type { ApiDeps, ApiEnv } from '../types';

// api -------------------------------------------------------------------------

export function createSiteRoutes(deps: Pick<ApiDeps, 'getSite'>): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();

  app.get('/', async (c) => c.json(await deps.getSite()));

  return app;
}
