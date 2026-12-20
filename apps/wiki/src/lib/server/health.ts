import { healthService, type AppHealthResponse } from './api/services';

// types -----------------------------------------------------------------------

export type { AppHealthResponse };

// api -------------------------------------------------------------------------

/** Read-only server health and home-version status (never mutates DIFFWIKI_HOME). */
export function getAppHealth(): Promise<AppHealthResponse> {
  return healthService.getHealth();
}
