import { createLibLogger } from '@diffwiki/tsutils/logx';
import { HomeVersionTooNewError, LegacyMigrationRequiredError, WikiNotFoundError } from 'diffwiki-core';
import type { Context, ErrorHandler } from 'hono';
import type { HealthService } from '../services';
import type { ApiEnv } from '../types';

// api -------------------------------------------------------------------------

const log = createLibLogger('diffwiki', 'api');

/**
 * Centralized Hono error handler translating domain and home-version errors
 * into structured HTTP JSON responses.
 */
export function createErrorHandler(healthService: HealthService): ErrorHandler<ApiEnv> {
  return async function handleApiError(error: unknown, c: Context<ApiEnv>): Promise<Response> {
    if (error instanceof LegacyMigrationRequiredError || error instanceof HomeVersionTooNewError) {
      const health = await healthService.getHealth();
      const command = error instanceof LegacyMigrationRequiredError ? 'diffwiki migrate' : 'diffwiki update';
      log.warn('blocked request due to home version mismatch', {
        method: c.req.method,
        path: c.req.path,
        error: error.name,
        detectedVersion: error.detectedVersion,
        targetVersion: error.targetVersion,
      });
      return c.json(
        {
          error: error.name,
          message: error.message,
          status: health.status,
          command,
        },
        503,
      );
    }

    if (error instanceof WikiNotFoundError) {
      return c.json({ error: error.message }, 404);
    }

    const message = error instanceof Error ? error.message : String(error);
    log.error('unhandled api error', {
      method: c.req.method,
      path: c.req.path,
      error: message,
    });
    return c.json({ error: message }, 500);
  };
}
