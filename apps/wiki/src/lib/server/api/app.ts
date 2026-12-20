import { Hono } from 'hono';
import { readPage } from '../doc';
import { getLinkGraph } from '../graph';
import { getAppHealth } from '../health';
import { getSearchModes, runSearch } from '../search';
import { getSite } from '../site';
import { subscribe } from '../watch';
import { classifyOpenWikiError, getNavTree, getWikis, openRemoteWiki, refreshSingleWiki } from '../wikis';
import { createErrorHandler, loggingMiddleware } from './middleware';
import { createDocRoutes } from './routes/doc';
import { createGraphRoutes } from './routes/graph';
import { createHealthRoutes } from './routes/health';
import { createNavTreeRoutes } from './routes/nav-tree';
import { createSearchModesRoutes, createSearchRoutes } from './routes/search';
import { createSiteRoutes } from './routes/site';
import { createWatchRoutes } from './routes/watch';
import { createWikisRoutes } from './routes/wikis';
import type { ApiDeps, ApiEnv } from './types';

// api -------------------------------------------------------------------------

/** Compose the mounted Hono `/api/*` application from middleware and domain routes. */
export function createApiApp(overrides: Partial<ApiDeps> = {}): Hono<ApiEnv> {
  const deps: ApiDeps = { ...defaultDeps(), ...overrides };
  const app = new Hono<ApiEnv>().basePath('/api');

  app.use('*', loggingMiddleware);
  app.onError(createErrorHandler(deps.getAppHealth));

  app.route('/health', createHealthRoutes(deps));
  app.route('/wikis', createWikisRoutes(deps));
  app.route('/nav-tree', createNavTreeRoutes(deps));
  app.route('/doc', createDocRoutes(deps));
  app.route('/graph', createGraphRoutes(deps));
  app.route('/search', createSearchRoutes(deps));
  app.route('/search-modes', createSearchModesRoutes(deps));
  app.route('/site', createSiteRoutes(deps));
  app.route('/watch', createWatchRoutes(deps));

  return app;
}

/** Singleton Hono `/api/*` application mounted inside SvelteKit. */
export const apiApp = createApiApp();

// helpers ---------------------------------------------------------------------

function isStaticBuild(): boolean {
  return (
    process.env.DIFFWIKI_STATIC === '1' ||
    process.env.PUBLIC_DIFFWIKI_STATIC === '1' ||
    process.env.VITE_DIFFWIKI_STATIC === '1' ||
    import.meta.env?.PUBLIC_DIFFWIKI_STATIC === '1' ||
    import.meta.env?.VITE_DIFFWIKI_STATIC === '1'
  );
}

function defaultDeps(): ApiDeps {
  return {
    isStatic: isStaticBuild,
    getAppHealth,
    getWikis,
    getNavTree,
    openRemoteWiki,
    classifyOpenWikiError,
    refreshSingleWiki,
    readPage,
    getLinkGraph,
    runSearch,
    getSearchModes,
    getSite,
    subscribeWatch: subscribe,
    watchHeartbeatMs: 25_000,
  };
}
