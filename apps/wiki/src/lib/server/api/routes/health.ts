import { Hono } from 'hono';
import type { HealthService } from '../services';
import type { ApiEnv } from '../types';

// api -------------------------------------------------------------------------

export function createHealthRoutes(healthService: HealthService): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();

  app.get('/', async (c) => c.json(await healthService.getHealth()));

  return app;
}
