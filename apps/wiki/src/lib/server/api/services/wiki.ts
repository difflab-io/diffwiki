import { stat } from 'node:fs/promises';
import path from 'node:path';
import { createLibLogger } from '@diffwiki/tsutils/logx';
import { currentBranch } from '@diffwiki/tsutils/server/gitx';
import type { Logger } from '@logtape/logtape';
import {
  buildNavTree,
  buildSiteConfig,
  buildWikis,
  findWiki,
  InvalidTargetError,
  LegacyMigrationRequiredError,
  listPageHistory,
  openWikiByUrl,
  readPageAtRef,
  readPageMetaArtifact,
  readPageMetaRecords,
  readPageRevision,
  refreshWiki,
  resolveHome,
  resolvePage,
  resolvePublishedRef,
  showSystemEnabled,
  updateWikiTitle,
  WikiAlreadyAddedError,
  WikiExistsError,
  WikiNotFoundError,
  WikiReadOnlyError,
  WikiSourceNotFoundError,
  type LinkGraph,
  type LocalGraph,
  type MetaArtifactData,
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
  readonly updateWikiTitle?: typeof updateWikiTitle;
  readonly invalidateLinkGraph?: typeof invalidateLinkGraph;
  readonly resolvePage?: typeof resolvePage;
  readonly findWiki?: typeof findWiki;
  readonly currentBranch?: typeof currentBranch;
  readonly resolvePublishedRef?: typeof resolvePublishedRef;
  readonly readPageAtRef?: typeof readPageAtRef;
  readonly readPageMetaArtifact?: typeof readPageMetaArtifact;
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
  private readonly deps: Required<Omit<WikiServiceOptions, 'logger'>>;
  private readonly logger: Logger;
  private navTreeCache = new Map<string, { tree: WikiTree[]; expiresAt: number }>();
  private navTreeInFlight = new Map<string, Promise<WikiTree[]>>();

  constructor(options: WikiServiceOptions = {}) {
    this.deps = { ...defaultWikiDeps(), ...stripUndefined(options) };
    this.logger = options.logger ?? createLibLogger('diffwiki', 'wiki');
  }

  isStatic(): boolean {
    return this.deps.isStatic();
  }

  async listWikis(): Promise<WikiInfo[]> {
    const showSystem = await this.deps.showSystemEnabled();
    const wikis = await this.deps.buildWikis({ showSystem });
    this.logger.debug('listed wikis', { count: wikis.length, showSystem });
    return wikis;
  }

  async getNavTree(): Promise<WikiTree[]> {
    const showSystem = await this.deps.showSystemEnabled();
    const stamp = await readWikisRegistryStamp();
    const key = `${showSystem}:${stamp}`;
    const now = Date.now();
    const hit = this.navTreeCache.get(key);
    if (hit && hit.expiresAt > now) return hit.tree;
    let pending = this.navTreeInFlight.get(key);
    if (!pending) {
      pending = this.deps
        .buildNavTree({ showSystem })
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
    const { wiki, created } = await this.deps.openWikiByUrl({ url, subPath });
    if (created) {
      this.deps.invalidateLinkGraph();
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
    await this.deps.refreshWiki(slug);
    this.deps.invalidateLinkGraph();
    this.invalidateNavTree();
    const infos = await this.listWikis();
    const found = infos.find((entry) => entry.slug === slug);
    if (!found) throw new Error(`wiki "${slug}" not found after refresh`);
    this.logger.info('refreshed wiki', { slug });
    return found;
  }

  async updateWikiTitle(slug: string, title: string, opts?: { syncConfig?: boolean }): Promise<WikiInfo> {
    const updated = await this.deps.updateWikiTitle(slug, title, opts);
    this.deps.invalidateLinkGraph();
    this.invalidateNavTree();
    const infos = await this.listWikis();
    const found = infos.find((entry) => entry.slug === slug) ?? toFallbackWikiInfo(updated);
    this.logger.info('updated wiki display title', { slug, title: found.title, syncConfig: Boolean(opts?.syncConfig) });
    return found;
  }

  classifyRenameWikiError(err: unknown): OpenWikiHttpError {
    if (err instanceof InvalidTargetError) {
      return { status: 400, message: err.message, code: err.name };
    }
    if (err instanceof WikiNotFoundError) {
      return { status: 404, message: err.message, code: err.name };
    }
    if (err instanceof WikiReadOnlyError) {
      return { status: 403, message: err.message, code: err.name };
    }
    return { status: 500, message: err instanceof Error ? err.message : String(err) };
  }

  async readPage(wiki: string, slug: string): Promise<PageData | null> {
    let page: PageData | null = null;
    let pubRef: string | undefined;
    if (!this.isStatic()) {
      const entry = await this.deps.findWiki(wiki).catch(() => undefined);
      if (entry) {
        const branch = await this.deps.currentBranch(entry.repoRoot).catch(() => undefined);
        pubRef = await this.deps.resolvePublishedRef(entry).catch(() => undefined);
        if (branch && (branch.startsWith('user/') || branch.startsWith('learning/')) && pubRef) {
          page = await this.deps.readPageAtRef(wiki, slug, pubRef).catch(() => null);
        }
      }
    }
    if (!page) {
      page = await this.deps.resolvePage(wiki, slug);
    }
    if (!page && pubRef) {
      page = await this.deps.readPageAtRef(wiki, slug, pubRef).catch(() => null);
    }
    this.logger.debug('read page', { wiki, slug, found: page != null });
    return page;
  }

  async getLocalGraph(wiki: string, slug: string): Promise<LocalGraph> {
    const fullGraph = await this.deps.buildLinkGraph();
    return this.deps.localGraph(fullGraph, `${wiki}/${slug}`);
  }

  async listPageHistory(wiki: string, slug: string, limit?: number): Promise<PageRevisionSummary[]> {
    const revisions = await this.deps.listPageHistory(wiki, slug, { limit });
    this.logger.debug('listed page history', { wiki, slug, count: revisions.length });
    return revisions;
  }

  async readPageRevision(wiki: string, slug: string, sha: string): Promise<PageRevisionSnapshot | null> {
    const snapshot = await this.deps.readPageRevision(wiki, slug, sha);
    this.logger.debug('read page revision', { wiki, slug, sha, found: snapshot != null });
    return snapshot;
  }

  async readPageMeta(
    wiki: string,
    slug: string,
    opts?: { ref?: string; allowDiskFallback?: boolean; artifactQuery?: string },
  ): Promise<PageMetaRecordsResult> {
    const result = await this.deps.readPageMetaRecords(wiki, slug, opts);
    this.logger.debug('read page meta records', { wiki, slug, ref: result.ref, count: result.records.length });
    return result;
  }

  async readPageMetaArtifact(
    wiki: string,
    slug: string,
    artifactPath: string,
    opts?: { ref?: string; allowDiskFallback?: boolean },
  ): Promise<MetaArtifactData | null> {
    const artifact = await this.deps.readPageMetaArtifact(wiki, slug, artifactPath, opts);
    this.logger.debug('read page meta artifact', {
      wiki,
      slug,
      artifactPath,
      found: artifact != null,
    });
    return artifact;
  }

  async getLinkGraph(): Promise<LinkGraph> {
    const graph = await this.deps.buildLinkGraph();
    this.logger.debug('built link graph', { nodes: graph.nodes.length, edges: graph.edges.length });
    return graph;
  }

  getSite(): Promise<SiteConfig> {
    return this.deps.buildSiteConfig();
  }

  subscribeWatch(listener: (change: ArticleChange) => void): () => void {
    return this.deps.subscribeWatch((change) => {
      this.invalidateNavTree();
      listener(change);
    });
  }
}

/** Default wiki service singleton for SvelteKit routes and API handlers. */
export const wikiService = new WikiService();

// helpers ---------------------------------------------------------------------

const NAV_TREE_TTL_MS = 5_000;

function defaultWikiDeps(): Required<Omit<WikiServiceOptions, 'logger'>> {
  return {
    isStatic: isStaticBuild,
    showSystemEnabled,
    buildWikis,
    buildNavTree,
    openWikiByUrl,
    refreshWiki,
    updateWikiTitle,
    invalidateLinkGraph,
    resolvePage,
    findWiki,
    currentBranch,
    resolvePublishedRef,
    readPageAtRef,
    readPageMetaArtifact,
    readPageMetaRecords,
    listPageHistory,
    readPageRevision,
    buildLinkGraph,
    localGraph,
    buildSiteConfig,
    subscribeWatch: subscribe,
  };
}

function stripUndefined<T extends object>(obj: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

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
