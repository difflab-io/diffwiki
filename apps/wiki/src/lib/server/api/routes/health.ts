import { Hono } from 'hono';
import type { ApiDeps, ApiEnv } from '../types';

// api -------------------------------------------------------------------------

export function createHealthRoutes(deps: Pick<ApiDeps, 'getAppHealth'>): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();

  app.get('/', async (c) => c.json(await deps.getAppHealth()));

  return app;
}
