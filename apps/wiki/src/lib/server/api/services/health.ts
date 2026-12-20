import { defineService } from '@diffwiki/tsutils/service';
import {
  CORE_VERSION,
  detectHomeVersionStatus,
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

export interface HealthServiceDeps {
  version: string;
  resolveHome: typeof resolveHome;
  resolveTargetVersion: typeof resolveTargetVersion;
  detectHomeVersionStatus: typeof detectHomeVersionStatus;
}

export interface HealthService {
  getHealth(): Promise<AppHealthResponse>;
}

// api -------------------------------------------------------------------------

/** Create the app-level health service with an injectable logger and home probes. */
export const createHealthService = defineService<HealthService, HealthServiceDeps>({
  name: 'health',
  defaults: () => ({
    version: resolveAppVersion(),
    resolveHome,
    resolveTargetVersion,
    detectHomeVersionStatus,
  }),
  create: ({ logger, deps }) => ({
    async getHealth(): Promise<AppHealthResponse> {
      const home = deps.resolveHome();
      const status = await deps.detectHomeVersionStatus({
        home,
        targetVersion: deps.resolveTargetVersion(deps.version),
      });
      const ok = status.state === 'current' || status.state === 'fresh';
      logger.debug('health check', { ok, version: deps.version, home, state: status.state });
      return { ok, version: deps.version, home, status };
    },
  }),
});

/** Default health service singleton for SvelteKit routes and API handlers. */
export const healthService = createHealthService();

// helpers ---------------------------------------------------------------------

function resolveAppVersion(): string {
  return typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : CORE_VERSION;
}
