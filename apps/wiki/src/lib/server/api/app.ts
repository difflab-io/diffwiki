import { Hono } from 'hono';
import { createErrorHandler, loggingMiddleware } from './middleware';
import { createDocRoutes } from './routes/doc';
import { createDraftRoutes } from './routes/drafts';
import { createGraphRoutes } from './routes/graph';
import { createHealthRoutes } from './routes/health';
import { createNavTreeRoutes } from './routes/nav-tree';
import { createSearchModesRoutes, createSearchRoutes } from './routes/search';
import { createSiteRoutes } from './routes/site';
import { createWatchRoutes } from './routes/watch';
import { createWikisRoutes } from './routes/wikis';
import {
  DraftService,
  HealthService,
  SearchService,
  WikiService,
  draftService as defaultDraftService,
  healthService as defaultHealthService,
  searchService as defaultSearchService,
  wikiService as defaultWikiService,
} from './services';
import type { ApiAppOptions, ApiEnv } from './types';

// api -------------------------------------------------------------------------

const DEFAULT_WATCH_HEARTBEAT_MS = 25_000;

/** Compose the mounted Hono `/api/*` application from middleware, services, and domain routes. */
export function createApiApp(options: ApiAppOptions = {}): Hono<ApiEnv> {
  const healthService = options.healthService ?? new HealthService();
  const wikiService = options.wikiService ?? new WikiService();
  const searchService = options.searchService ?? new SearchService();
  const draftService = options.draftService ?? new DraftService({ forgeFactory: options.forgeFactory });
  const watchHeartbeatMs = options.watchHeartbeatMs ?? DEFAULT_WATCH_HEARTBEAT_MS;
  const app = new Hono<ApiEnv>().basePath('/api');

  app.use('*', loggingMiddleware);
  if (options.authMiddleware) {
    app.use('*', options.authMiddleware);
  }
  app.onError(createErrorHandler(healthService));

  app.route('/health', createHealthRoutes(healthService));
  app.route('/wikis', createWikisRoutes(wikiService));
  app.route('/nav-tree', createNavTreeRoutes(wikiService));
  app.route('/doc', createDocRoutes(wikiService, { draftService, resolveActor: options.resolveActor }));
  app.route('/drafts', createDraftRoutes(draftService, { resolveActor: options.resolveActor }));
  app.route('/graph', createGraphRoutes(wikiService));
  app.route('/search', createSearchRoutes(searchService));
  app.route('/search-modes', createSearchModesRoutes(searchService));
  app.route('/site', createSiteRoutes(wikiService));
  app.route('/watch', createWatchRoutes(wikiService, watchHeartbeatMs));

  return app;
}

/** Singleton Hono `/api/*` application mounted inside SvelteKit. */
export const apiApp = createApiApp({
  healthService: defaultHealthService,
  wikiService: defaultWikiService,
  searchService: defaultSearchService,
  draftService: defaultDraftService,
});
