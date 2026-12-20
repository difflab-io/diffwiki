import { createLibLogger } from '@diffwiki/tsutils/logx';
import type { Logger } from '@logtape/logtape';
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

export interface HealthServiceOptions {
  readonly version?: string;
  readonly resolveHome?: typeof resolveHome;
  readonly resolveTargetVersion?: typeof resolveTargetVersion;
  readonly detectHomeVersionStatus?: typeof detectHomeVersionStatus;
  readonly logger?: Logger;
}

// api -------------------------------------------------------------------------

/** App-level health service owning home version detection and injectable logging. */
export class HealthService {
  private readonly version: string;
  private readonly resolveHomeFn: typeof resolveHome;
  private readonly resolveTargetVersionFn: typeof resolveTargetVersion;
  private readonly detectHomeVersionStatusFn: typeof detectHomeVersionStatus;
  private readonly logger: Logger;

  constructor(options: HealthServiceOptions = {}) {
    this.version = options.version ?? resolveAppVersion();
    this.resolveHomeFn = options.resolveHome ?? resolveHome;
    this.resolveTargetVersionFn = options.resolveTargetVersion ?? resolveTargetVersion;
    this.detectHomeVersionStatusFn = options.detectHomeVersionStatus ?? detectHomeVersionStatus;
    this.logger = options.logger ?? createLibLogger('diffwiki', 'health');
  }

  async getHealth(): Promise<AppHealthResponse> {
    const home = this.resolveHomeFn();
    const status = await this.detectHomeVersionStatusFn({
      home,
      targetVersion: this.resolveTargetVersionFn(this.version),
    });
    const ok = status.state === 'current' || status.state === 'fresh';
    this.logger.debug('health check', { ok, version: this.version, home, state: status.state });
    return { ok, version: this.version, home, status };
  }
}

/** Default health service singleton for SvelteKit routes and API handlers. */
export const healthService = new HealthService();

// helpers ---------------------------------------------------------------------

function resolveAppVersion(): string {
  return typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : CORE_VERSION;
}
