import {
  CORE_VERSION,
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
