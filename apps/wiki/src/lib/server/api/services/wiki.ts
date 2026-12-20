import { defineService } from '@diffwiki/tsutils/service';
import {
  buildLinkGraph,
  buildNavTree,
  buildSiteConfig,
  buildWikis,
  InvalidTargetError,
  invalidateLinkGraph,
  LegacyMigrationRequiredError,
  openWikiByUrl,
  refreshWiki,
  resolvePage,
  showSystemEnabled,
  WikiAlreadyAddedError,
  WikiExistsError,
  WikiSourceNotFoundError,
  type LinkGraph,
  type PageData,
  type SiteConfig,
  type WikiEntry,
  type WikiInfo,
  type WikiTree,
} from 'diffwiki-core';
import { subscribe, type ArticleChange } from '../../watch';

// types -----------------------------------------------------------------------

export interface OpenWikiHttpError {
  status: number;
  message: string;
  code?: string;
}

export interface OpenRemoteWikiResult {
  wiki: WikiInfo;
  created: boolean;
}

export interface WikiServiceDeps {
  isStatic: () => boolean;
  showSystemEnabled: typeof showSystemEnabled;
  buildWikis: typeof buildWikis;
  buildNavTree: typeof buildNavTree;
  openWikiByUrl: typeof openWikiByUrl;
  refreshWiki: typeof refreshWiki;
  invalidateLinkGraph: typeof invalidateLinkGraph;
  resolvePage: typeof resolvePage;
  buildLinkGraph: typeof buildLinkGraph;
  buildSiteConfig: typeof buildSiteConfig;
  subscribeWatch: typeof subscribe;
}

export interface WikiService {
  isStatic(): boolean;
  listWikis(): Promise<WikiInfo[]>;
  getNavTree(): Promise<WikiTree[]>;
  openRemoteWiki(url: string, subPath?: string): Promise<OpenRemoteWikiResult>;
  classifyOpenWikiError(err: unknown): OpenWikiHttpError;
  refreshWiki(slug: string): Promise<WikiInfo>;
  readPage(wiki: string, slug: string): Promise<PageData | null>;
  getLinkGraph(): Promise<LinkGraph>;
  getSite(): Promise<SiteConfig>;
  subscribeWatch(listener: (change: ArticleChange) => void): () => void;
}

// api -------------------------------------------------------------------------

/** Create the app-level wiki service owning app state, cache invalidation, error mapping, and logging. */
export const createWikiService = defineService<WikiService, WikiServiceDeps>({
  name: 'wiki',
  defaults: () => ({
    isStatic: isStaticBuild,
    showSystemEnabled,
    buildWikis,
    buildNavTree,
    openWikiByUrl,
    refreshWiki,
    invalidateLinkGraph,
    resolvePage,
    buildLinkGraph,
    buildSiteConfig,
    subscribeWatch: subscribe,
  }),
  create: ({ logger, deps }) => {
    const listWikis = async (): Promise<WikiInfo[]> => {
      const showSystem = await deps.showSystemEnabled();
      const wikis = await deps.buildWikis({ showSystem });
      logger.debug('listed wikis', { count: wikis.length, showSystem });
      return wikis;
    };

    return {
      isStatic: () => deps.isStatic(),
      listWikis,
      async getNavTree(): Promise<WikiTree[]> {
        const showSystem = await deps.showSystemEnabled();
        const tree = await deps.buildNavTree({ showSystem });
        logger.debug('built nav tree', { wikis: tree.length, showSystem });
        return tree;
      },
      async openRemoteWiki(url: string, subPath?: string): Promise<OpenRemoteWikiResult> {
        const { wiki, created } = await deps.openWikiByUrl({ url, subPath });
        if (created) deps.invalidateLinkGraph();
        logger.info('opened remote wiki', { slug: wiki.slug, url, created });
        const infos = await listWikis();
        const info = infos.find((entry) => entry.slug === wiki.slug) ?? toFallbackWikiInfo(wiki);
        return { wiki: info, created };
      },
      classifyOpenWikiError(err: unknown): OpenWikiHttpError {
        const classified = mapOpenWikiError(err);
        logger.warn('open remote wiki failed', {
          status: classified.status,
          code: classified.code,
          error: classified.message,
        });
        return classified;
      },
      async refreshWiki(slug: string): Promise<WikiInfo> {
        await deps.refreshWiki(slug);
        deps.invalidateLinkGraph();
        const infos = await listWikis();
        const found = infos.find((entry) => entry.slug === slug);
        if (!found) throw new Error(`wiki "${slug}" not found after refresh`);
        logger.info('refreshed wiki', { slug });
        return found;
      },
      async readPage(wiki: string, slug: string): Promise<PageData | null> {
        const page = await deps.resolvePage(wiki, slug);
        logger.debug('read page', { wiki, slug, found: page != null });
        return page;
      },
      async getLinkGraph(): Promise<LinkGraph> {
        const graph = await deps.buildLinkGraph();
        logger.debug('built link graph', { nodes: graph.nodes.length, edges: graph.edges.length });
        return graph;
      },
      getSite(): Promise<SiteConfig> {
        return deps.buildSiteConfig();
      },
      subscribeWatch(listener: (change: ArticleChange) => void): () => void {
        return deps.subscribeWatch(listener);
      },
    };
  },
});

/** Default wiki service singleton for SvelteKit routes and API handlers. */
export const wikiService = createWikiService();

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

function mapOpenWikiError(err: unknown): OpenWikiHttpError {
  if (err instanceof InvalidTargetError) {
    return { status: 400, message: err.message, code: err.name };
  }
  if (err instanceof WikiSourceNotFoundError) {
    return { status: 422, message: err.message, code: err.name };
  }
  if (err instanceof LegacyMigrationRequiredError) {
    return { status: 409, message: err.message, code: 'LEGACY_MIGRATION_REQUIRED' };
  }
  if (err instanceof WikiAlreadyAddedError || err instanceof WikiExistsError) {
    return { status: 409, message: err.message, code: err.name };
  }
  return { status: 500, message: err instanceof Error ? err.message : String(err) };
}

function toFallbackWikiInfo(wiki: WikiEntry): WikiInfo {
  return {
    slug: wiki.slug,
    title: wiki.title,
    path: wiki.path,
    repoRoot: wiki.repoRoot,
    subPath: wiki.subPath,
    source: wiki.source,
    managed: wiki.managed,
    writable: wiki.writable,
    writableCheckedAt: wiki.writableCheckedAt,
    audience: wiki.audience,
  };
}
