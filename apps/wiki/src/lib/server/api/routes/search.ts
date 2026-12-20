import { Hono } from 'hono';
import type { SearchService } from '../services';
import type { ApiEnv } from '../types';

// api -------------------------------------------------------------------------

export function createSearchRoutes(searchService: SearchService): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();

  app.get('/', async (c) => {
    const q = c.req.query('q') ?? '';
    const wiki = c.req.query('w') ?? undefined;
    const prefix = c.req.query('prefix') ?? undefined;
    const engine = c.req.query('engine') ?? undefined;
    const type = c.req.query('type') ?? undefined;
    return c.json(await searchService.search({ q, wiki, prefix, engine, type }));
  });

  return app;
}

export function createSearchModesRoutes(searchService: SearchService): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();

  app.get('/', async (c) => c.json(await searchService.getModes()));

  return app;
}
