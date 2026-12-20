import { Hono } from 'hono';
import type { WikiService } from '../services';
import type { ApiEnv } from '../types';

// api -------------------------------------------------------------------------

export function createGraphRoutes(wikiService: WikiService): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();

  app.get('/', async (c) => c.json(await wikiService.getLinkGraph()));

  return app;
}
