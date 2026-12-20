import { json } from '@sveltejs/kit';
import {
  CORE_VERSION,
  HomeVersionTooNewError,
  LegacyMigrationRequiredError,
  detectHomeVersionStatus,
  getLogger,
  resolveHome,
  resolveTargetVersion,
  type HomeVersionStatus,
} from 'diffwiki-core';

declare const __APP_VERSION__: string | undefined;

// types -----------------------------------------------------------------------

export interface AppHealthResponse {
  ok: boolean;
  version: string;
  home: string;
  status: HomeVersionStatus;
}

// api -------------------------------------------------------------------------

const log = getLogger('health');
const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : CORE_VERSION;

/** Read-only server health and home-version status (never mutates DIFFWIKI_HOME). */
export async function getAppHealth(): Promise<AppHealthResponse> {
  const home = resolveHome();
  const status = await detectHomeVersionStatus({ home, targetVersion: resolveTargetVersion(APP_VERSION) });
  const ok = status.state === 'current' || status.state === 'fresh';
  log.debug('health check', { ok, version: APP_VERSION, home, state: status.state });
  return { ok, version: APP_VERSION, home, status };
}

/**
 * Wrap a SvelteKit API route handler so LegacyMigrationRequiredError and
 * HomeVersionTooNewError return structured HTTP 503 responses instead of 500s.
 */
export async function withVersionGuard(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof LegacyMigrationRequiredError || err instanceof HomeVersionTooNewError) {
      const health = await getAppHealth();
      const command = err instanceof LegacyMigrationRequiredError ? 'diffwiki migrate' : 'diffwiki update';
      log.warn('blocked request due to home version mismatch', {
        error: err.name,
        detectedVersion: err.detectedVersion,
        targetVersion: err.targetVersion,
      });
      return json(
        {
          error: err.name,
          message: err.message,
          status: health.status,
          command,
        },
        { status: 503 },
      );
    }
    throw err;
  }
}
