import { stat } from 'node:fs/promises';
import path from 'node:path';
import { createLibLogger } from '@diffwiki/tsutils/logx';
import type { Logger } from '@logtape/logtape';
import {
  buildNavTree,
  buildSiteConfig,
  buildWikis,
  currentBranch,
  findWiki,
  InvalidTargetError,
  LegacyMigrationRequiredError,
  listPageHistory,
  openWikiByUrl,
  readPageAtRef,
  readPageMetaRecords,
  readPageRevision,
  refreshWiki,
  resolveHome,
  resolvePage,
  resolvePublishedRef,
  showSystemEnabled,
  WikiAlreadyAddedError,
  WikiExistsError,
  WikiSourceNotFoundError,
  type LinkGraph,
  type LocalGraph,
  type PageData,
  type PageMetaRecordsResult,
  type PageRevisionSnapshot,
  type PageRevisionSummary,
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
  readonly findWiki?: typeof findWiki;
  readonly currentBranch?: typeof currentBranch;
  readonly resolvePublishedRef?: typeof resolvePublishedRef;
  readonly readPageAtRef?: typeof readPageAtRef;
  readonly readPageMetaRecords?: typeof readPageMetaRecords;
  readonly listPageHistory?: typeof listPageHistory;
  readonly readPageRevision?: typeof readPageRevision;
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
  private readonly findWikiFn: typeof findWiki;
  private readonly currentBranchFn: typeof currentBranch;
  private readonly resolvePublishedRefFn: typeof resolvePublishedRef;
  private readonly readPageAtRefFn: typeof readPageAtRef;
  private readonly readPageMetaRecordsFn: typeof readPageMetaRecords;
  private readonly listPageHistoryFn: typeof listPageHistory;
  private readonly readPageRevisionFn: typeof readPageRevision;
  private readonly buildLinkGraphFn: typeof buildLinkGraph;
  private readonly localGraphFn: typeof localGraph;
  private readonly buildSiteConfigFn: typeof buildSiteConfig;
  private readonly subscribeWatchFn: typeof subscribe;
  private readonly logger: Logger;
  private navTreeCache = new Map<string, { tree: WikiTree[]; expiresAt: number }>();
  private navTreeInFlight = new Map<string, Promise<WikiTree[]>>();

  constructor(options: WikiServiceOptions = {}) {
    this.isStaticFn = options.isStatic ?? isStaticBuild;
    this.showSystemEnabledFn = options.showSystemEnabled ?? showSystemEnabled;
    this.buildWikisFn = options.buildWikis ?? buildWikis;
    this.buildNavTreeFn = options.buildNavTree ?? buildNavTree;
    this.openWikiByUrlFn = options.openWikiByUrl ?? openWikiByUrl;
    this.refreshWikiFn = options.refreshWiki ?? refreshWiki;
    this.invalidateLinkGraphFn = options.invalidateLinkGraph ?? invalidateLinkGraph;
    this.resolvePageFn = options.resolvePage ?? resolvePage;
    this.findWikiFn = options.findWiki ?? findWiki;
    this.currentBranchFn = options.currentBranch ?? currentBranch;
    this.resolvePublishedRefFn = options.resolvePublishedRef ?? resolvePublishedRef;
    this.readPageAtRefFn = options.readPageAtRef ?? readPageAtRef;
    this.readPageMetaRecordsFn = options.readPageMetaRecords ?? readPageMetaRecords;
    this.listPageHistoryFn = options.listPageHistory ?? listPageHistory;
    this.readPageRevisionFn = options.readPageRevision ?? readPageRevision;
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
    const stamp = await readWikisRegistryStamp();
    const key = `${showSystem}:${stamp}`;
    const now = Date.now();
    const hit = this.navTreeCache.get(key);
    if (hit && hit.expiresAt > now) return hit.tree;
    let pending = this.navTreeInFlight.get(key);
    if (!pending) {
      pending = this.buildNavTreeFn({ showSystem })
        .then((tree) => {
          this.navTreeCache.clear();
          this.navTreeCache.set(key, { tree, expiresAt: Date.now() + NAV_TREE_TTL_MS });
          return tree;
        })
        .finally(() => {
          this.navTreeInFlight.delete(key);
        });
      this.navTreeInFlight.set(key, pending);
    }
    const tree = await pending;
    this.logger.debug('built nav tree', { wikis: tree.length, showSystem });
    return tree;
  }

  invalidateNavTree(): void {
    this.navTreeCache.clear();
  }

  async openRemoteWiki(url: string, subPath?: string): Promise<OpenRemoteWikiResult> {
    const { wiki, created } = await this.openWikiByUrlFn({ url, subPath });
    if (created) {
      this.invalidateLinkGraphFn();
      this.invalidateNavTree();
    }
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
    this.invalidateNavTree();
    const infos = await this.listWikis();
    const found = infos.find((entry) => entry.slug === slug);
    if (!found) throw new Error(`wiki "${slug}" not found after refresh`);
    this.logger.info('refreshed wiki', { slug });
    return found;
  }

  async readPage(wiki: string, slug: string): Promise<PageData | null> {
    let page: PageData | null = null;
    if (!this.isStatic()) {
      const entry = await this.findWikiFn(wiki).catch(() => undefined);
      if (entry) {
        const branch = await this.currentBranchFn(entry.repoRoot).catch(() => undefined);
        if (branch && (branch.startsWith('user/') || branch.startsWith('learning/'))) {
          const pubRef = await this.resolvePublishedRefFn(entry).catch(() => undefined);
          if (pubRef) {
            page = await this.readPageAtRefFn(wiki, slug, pubRef).catch(() => null);
          }
        }
      }
    }
    if (!page) {
      page = await this.resolvePageFn(wiki, slug);
    }
    this.logger.debug('read page', { wiki, slug, found: page != null });
    return page;
  }

  async getLocalGraph(wiki: string, slug: string): Promise<LocalGraph> {
    const fullGraph = await this.buildLinkGraphFn();
    return this.localGraphFn(fullGraph, `${wiki}/${slug}`);
  }

  async listPageHistory(wiki: string, slug: string, limit?: number): Promise<PageRevisionSummary[]> {
    const revisions = await this.listPageHistoryFn(wiki, slug, { limit });
    this.logger.debug('listed page history', { wiki, slug, count: revisions.length });
    return revisions;
  }

  async readPageRevision(wiki: string, slug: string, sha: string): Promise<PageRevisionSnapshot | null> {
    const snapshot = await this.readPageRevisionFn(wiki, slug, sha);
    this.logger.debug('read page revision', { wiki, slug, sha, found: snapshot != null });
    return snapshot;
  }

  async readPageMeta(
    wiki: string,
    slug: string,
    opts?: { ref?: string; allowDiskFallback?: boolean },
  ): Promise<PageMetaRecordsResult> {
    const result = await this.readPageMetaRecordsFn(wiki, slug, opts);
    this.logger.debug('read page meta records', { wiki, slug, ref: result.ref, count: result.records.length });
    return result;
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
    return this.subscribeWatchFn((change) => {
      this.invalidateNavTree();
      listener(change);
    });
  }
}

/** Default wiki service singleton for SvelteKit routes and API handlers. */
export const wikiService = new WikiService();

// helpers ---------------------------------------------------------------------

const NAV_TREE_TTL_MS = 5_000;

async function readWikisRegistryStamp(): Promise<string> {
  try {
    const s = await stat(path.join(resolveHome(), 'wikis.json'));
    return `${s.mtimeMs}:${s.size}`;
  } catch {
    return 'none';
  }
}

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
