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
  const core = options.coreServices;
  const healthService =
    options.healthService ??
    new HealthService(
      core
        ? {
            resolveHome: () => core.store.paths().home,
            detectHomeVersionStatus: (opts) => core.store.detectHomeVersionStatus(opts),
          }
        : undefined,
    );
  const wikiService =
    options.wikiService ??
    new WikiService(
      core
        ? {
            showSystemEnabled: () => core.config.isShowSystemEnabled(),
            findWiki: (slug) => core.wikis.find(slug),
            openWikiByUrl: (opts) => core.wikis.openByUrl(opts),
            refreshWiki: (slug, opts) => core.wikis.refresh(slug, opts),
            listPageHistory: (wiki, slug, opts) => core.history.listHistory(wiki, slug, opts),
            readPageRevision: (wiki, slug, sha, opts) => core.history.readRevision(wiki, slug, sha, opts),
            readPageMetaRecords: (wiki, slug, opts) => core.history.readMetaRecords(wiki, slug, opts),
            readPageMetaArtifact: (wiki, slug, artifactPath, opts) =>
              core.history.readMetaArtifact(wiki, slug, artifactPath, opts),
            readPageAtRef: (wiki, slug, ref, opts) => core.history.readAtRef(wiki, slug, ref, opts),
          }
        : undefined,
    );
  const searchService = options.searchService ?? new SearchService();
  const draftService =
    options.draftService ??
    new DraftService({
      forgeFactory: options.forgeFactory,
      ...(core
        ? {
            findWiki: (slug) => core.wikis.find(slug),
            listDrafts: (wiki, opts) => core.drafts.list(wiki, opts),
            resolveDraftRef: (wiki, sel, opts) => core.drafts.resolveRef(wiki, sel, opts),
            writeDraftArticle: (wiki, slug, opts) => core.drafts.write(wiki, slug, opts ?? {}),
            discardDraftArticle: (wiki, slug, opts) => core.drafts.discard(wiki, slug, opts),
            publishPage: (wiki, slug, opts) => core.publish.publishPage(wiki, slug, opts),
            readPageAtRef: (wiki, slug, ref, opts) => core.history.readAtRef(wiki, slug, ref, opts),
            readPageMetaRecords: (wiki, slug, opts) => core.history.readMetaRecords(wiki, slug, opts),
            readPageMetaArtifact: (wiki, slug, artifactPath, opts) =>
              core.history.readMetaArtifact(wiki, slug, artifactPath, opts),
          }
        : {}),
    });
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
