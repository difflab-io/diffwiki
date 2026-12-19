import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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

// types -----------------------------------------------------------------------

export interface AppHealthResponse {
  ok: boolean;
  version: string;
  home: string;
  status: HomeVersionStatus;
}

// api -------------------------------------------------------------------------

const log = getLogger('health');
const APP_VERSION = readAppVersion();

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

// helpers ---------------------------------------------------------------------

function readAppVersion(): string {
  try {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    for (const rel of ['../../../package.json', '../../../../package.json', '../../package.json']) {
      try {
        const parsed = JSON.parse(readFileSync(path.resolve(dir, rel), 'utf8')) as { name?: string; version?: string };
        if (parsed.name === 'diffwiki-app' && typeof parsed.version === 'string') {
          return parsed.version;
        }
      } catch {
        /* try next */
      }
    }
  } catch {
    /* fallback */
  }
  return CORE_VERSION;
}
