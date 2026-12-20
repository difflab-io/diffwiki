import type { HealthService, SearchService, WikiService } from './services';

// types -----------------------------------------------------------------------

export interface ApiEnv {
  Variables: Record<string, never>;
}

export interface ApiServices {
  healthService: HealthService;
  wikiService: WikiService;
  searchService: SearchService;
}

export interface ApiAppOptions extends Partial<ApiServices> {
  watchHeartbeatMs?: number;
}
