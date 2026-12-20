import { Hono } from 'hono';
import type { ApiDeps, ApiEnv } from '../types';

// api -------------------------------------------------------------------------

export function createGraphRoutes(deps: Pick<ApiDeps, 'getLinkGraph'>): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();

  app.get('/', async (c) => c.json(await deps.getLinkGraph()));

  return app;
}
