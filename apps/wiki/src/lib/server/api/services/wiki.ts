import { createLibLogger } from '@diffwiki/tsutils/logx';
import type { Logger } from '@logtape/logtape';
import {
  buildNavTree,
  buildSiteConfig,
  buildWikis,
  InvalidTargetError,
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
import { buildLinkGraph, invalidateLinkGraph, localGraph } from 'diffwiki-graph/server';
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

export interface WikiServiceOptions {
  readonly isStatic?: () => boolean;
  readonly showSystemEnabled?: typeof showSystemEnabled;
  readonly buildWikis?: typeof buildWikis;
  readonly buildNavTree?: typeof buildNavTree;
  readonly openWikiByUrl?: typeof openWikiByUrl;
  readonly refreshWiki?: typeof refreshWiki;
  readonly invalidateLinkGraph?: typeof invalidateLinkGraph;
  readonly resolvePage?: typeof resolvePage;
  readonly buildLinkGraph?: typeof buildLinkGraph;
  readonly localGraph?: typeof localGraph;
  readonly buildSiteConfig?: typeof buildSiteConfig;
  readonly subscribeWatch?: typeof subscribe;
  readonly logger?: Logger;
}

// api -------------------------------------------------------------------------

/** App-level wiki service owning app state, cache invalidation, error mapping, and logging. */
export class WikiService {
  private readonly isStaticFn: () => boolean;
  private readonly showSystemEnabledFn: typeof showSystemEnabled;
  private readonly buildWikisFn: typeof buildWikis;
  private readonly buildNavTreeFn: typeof buildNavTree;
  private readonly openWikiByUrlFn: typeof openWikiByUrl;
  private readonly refreshWikiFn: typeof refreshWiki;
  private readonly invalidateLinkGraphFn: typeof invalidateLinkGraph;
  private readonly resolvePageFn: typeof resolvePage;
  private readonly buildLinkGraphFn: typeof buildLinkGraph;
  private readonly localGraphFn: typeof localGraph;
  private readonly buildSiteConfigFn: typeof buildSiteConfig;
  private readonly subscribeWatchFn: typeof subscribe;
  private readonly logger: Logger;

  constructor(options: WikiServiceOptions = {}) {
    this.isStaticFn = options.isStatic ?? isStaticBuild;
    this.showSystemEnabledFn = options.showSystemEnabled ?? showSystemEnabled;
    this.buildWikisFn = options.buildWikis ?? buildWikis;
    this.buildNavTreeFn = options.buildNavTree ?? buildNavTree;
    this.openWikiByUrlFn = options.openWikiByUrl ?? openWikiByUrl;
    this.refreshWikiFn = options.refreshWiki ?? refreshWiki;
    this.invalidateLinkGraphFn = options.invalidateLinkGraph ?? invalidateLinkGraph;
    this.resolvePageFn = options.resolvePage ?? resolvePage;
    this.buildLinkGraphFn = options.buildLinkGraph ?? buildLinkGraph;
    this.localGraphFn = options.localGraph ?? localGraph;
    this.buildSiteConfigFn = options.buildSiteConfig ?? buildSiteConfig;
    this.subscribeWatchFn = options.subscribeWatch ?? subscribe;
    this.logger = options.logger ?? createLibLogger('diffwiki', 'wiki');
  }

  isStatic(): boolean {
    return this.isStaticFn();
  }

  async listWikis(): Promise<WikiInfo[]> {
    const showSystem = await this.showSystemEnabledFn();
    const wikis = await this.buildWikisFn({ showSystem });
    this.logger.debug('listed wikis', { count: wikis.length, showSystem });
    return wikis;
  }

  async getNavTree(): Promise<WikiTree[]> {
    const showSystem = await this.showSystemEnabledFn();
    const tree = await this.buildNavTreeFn({ showSystem });
    this.logger.debug('built nav tree', { wikis: tree.length, showSystem });
    return tree;
  }

  async openRemoteWiki(url: string, subPath?: string): Promise<OpenRemoteWikiResult> {
    const { wiki, created } = await this.openWikiByUrlFn({ url, subPath });
    if (created) this.invalidateLinkGraphFn();
    this.logger.info('opened remote wiki', { slug: wiki.slug, url, created });
    const infos = await this.listWikis();
    const info = infos.find((entry) => entry.slug === wiki.slug) ?? toFallbackWikiInfo(wiki);
    return { wiki: info, created };
  }

  classifyOpenWikiError(err: unknown): OpenWikiHttpError {
    const classified = mapOpenWikiError(err);
    this.logger.warn('open remote wiki failed', {
      status: classified.status,
      code: classified.code,
      error: classified.message,
    });
    return classified;
  }

  async refreshWiki(slug: string): Promise<WikiInfo> {
    await this.refreshWikiFn(slug);
    this.invalidateLinkGraphFn();
    const infos = await this.listWikis();
    const found = infos.find((entry) => entry.slug === slug);
    if (!found) throw new Error(`wiki "${slug}" not found after refresh`);
    this.logger.info('refreshed wiki', { slug });
    return found;
  }

  async readPage(wiki: string, slug: string): Promise<PageData | null> {
    const page = await this.resolvePageFn(wiki, slug);
    this.logger.debug('read page', { wiki, slug, found: page != null });
    if (page?.kind !== 'doc') return page;
    const fullGraph = await this.buildLinkGraphFn();
    return {
      ...page,
      graph: this.localGraphFn(fullGraph, `${page.wiki}/${page.slug}`),
    };
  }

  async getLinkGraph(): Promise<LinkGraph> {
    const graph = await this.buildLinkGraphFn();
    this.logger.debug('built link graph', { nodes: graph.nodes.length, edges: graph.edges.length });
    return graph;
  }

  getSite(): Promise<SiteConfig> {
    return this.buildSiteConfigFn();
  }

  subscribeWatch(listener: (change: ArticleChange) => void): () => void {
    return this.subscribeWatchFn(listener);
  }
}

/** Default wiki service singleton for SvelteKit routes and API handlers. */
export const wikiService = new WikiService();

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
