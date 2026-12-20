import { Hono } from 'hono';
import type { ApiDeps, ApiEnv } from '../types';

// api -------------------------------------------------------------------------

export function createSearchRoutes(deps: Pick<ApiDeps, 'runSearch'>): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();

  app.get('/', async (c) => {
    const q = c.req.query('q') ?? '';
    const wiki = c.req.query('w') ?? undefined;
    const prefix = c.req.query('prefix') ?? undefined;
    const engine = c.req.query('engine') ?? undefined;
    const type = c.req.query('type') ?? undefined;
    return c.json(await deps.runSearch({ q, wiki, prefix, engine, type }));
  });

  return app;
}

export function createSearchModesRoutes(deps: Pick<ApiDeps, 'getSearchModes'>): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();

  app.get('/', async (c) => c.json(await deps.getSearchModes()));

  return app;
}
