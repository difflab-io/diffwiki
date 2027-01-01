/**
 * `StoreService`: DI-friendly storage service centralizing Diffwiki home paths,
 * SemVer migration guards, `wikis.json` persistence, directory article CRUD,
 * and colocated `.meta/` provenance operations.
 *
 * @module
 */

import { defineService, type BaseServiceDeps } from '@diffwiki/tsutils/service';
import {
  addTags,
  createArticle,
  removeArticle,
  removeTags,
  setArticleMeta,
  setTags,
  updateArticle,
  updateArticleBody,
  type ArticleUpdates,
} from '../articles';
import { buildArticleTree, listArticleTree, readArticle, wikiMeta } from '../browse';
import { detectLegacyLayout, ensureHome, type EnsureHomeOptions } from '../home';
import {
  createMetaRecord,
  deprecateMetaRecord,
  ensureArticleMeta,
  ensureWikiMeta,
  initMeta,
  reindexMeta,
  type CreateMetaRecordOptions,
  type DeprecateMetaOptions,
  type MetaRecordResult,
  type MetaResult,
} from '../meta';
import {
  assertHomeCurrent,
  detectHomeVersionStatus,
  runMigrations,
  type DetectHomeVersionOptions,
  type HomeVersionStatus,
  type MigrationRunResult,
  type RunMigrationsOptions,
} from '../migrate';
import { resolveHome } from '../paths';
import { readRegistry, registerWiki, unregisterWiki, writeRegistry } from '../registry';
import type { Article, ArticleContent, ArticleNode, Audience, PublishStatus, WikiEntry, WikiRegistry } from '../types';
import { resolveHomePaths, type DiffwikiHomePaths } from './schema';

// types -----------------------------------------------------------------------

export interface StoreServiceDeps extends BaseServiceDeps {
  readonly resolveHome: () => string;
}

export interface StoreServiceApi {
  paths(home?: string): DiffwikiHomePaths;
  detectLegacyLayout(home?: string): Promise<boolean>;
  ensureHome(opts?: EnsureHomeOptions): Promise<void>;
  detectHomeVersionStatus(opts?: DetectHomeVersionOptions): Promise<HomeVersionStatus>;
  assertHomeCurrent(opts?: DetectHomeVersionOptions): Promise<HomeVersionStatus>;
  runMigrations(opts?: RunMigrationsOptions): Promise<MigrationRunResult>;
  readRegistry(home?: string): Promise<WikiRegistry>;
  writeRegistry(registry: WikiRegistry, home?: string): Promise<void>;
  registerWiki(entry: WikiEntry, home?: string): Promise<void>;
  unregisterWiki(slug: string, home?: string): Promise<void>;
  buildArticleTree(relPaths: string[]): ArticleNode[];
  listArticleTree(wiki: string, prefix?: string): Promise<ArticleNode[]>;
  readArticle(wiki: string, slug: string): Promise<ArticleContent>;
  wikiMeta(wikiDirPath: string): Promise<{ title?: string; audience?: Audience; status?: PublishStatus }>;
  createArticle(opts: {
    target: string;
    body?: string;
    tags?: string[];
    audience?: Audience;
    status?: PublishStatus;
  }): Promise<Article>;
  updateArticle(target: string, updates: ArticleUpdates): Promise<Article>;
  updateArticleBody(target: string, body: string): Promise<Article>;
  setArticleMeta(target: string, patch: Partial<ArticleUpdates>): Promise<Article>;
  addTags(target: string, tags: string[]): Promise<Article>;
  removeTags(target: string, tags: string[]): Promise<Article>;
  setTags(target: string, tags: string[]): Promise<Article>;
  removeArticle(target: string): Promise<string>;
  ensureWikiMeta(entry: Pick<WikiEntry, 'slug' | 'path' | 'writable'>): Promise<string>;
  ensureArticleMeta(entry: Pick<WikiEntry, 'slug' | 'path' | 'writable'>, articlePath: string): Promise<string>;
  initMeta(entries: Pick<WikiEntry, 'slug' | 'path' | 'writable'>[]): Promise<MetaResult>;
  reindexMeta(wikiOrEntries?: string | Pick<WikiEntry, 'slug' | 'path' | 'writable'>[]): Promise<MetaResult>;
  createMetaRecord(
    entry: Pick<WikiEntry, 'slug' | 'path' | 'writable'>,
    target: string,
    kind: string,
    content: string,
    opts?: CreateMetaRecordOptions,
  ): Promise<MetaRecordResult>;
  deprecateMetaRecord(
    entry: Pick<WikiEntry, 'slug' | 'path' | 'writable'>,
    recordRelPath: string,
    opts?: DeprecateMetaOptions,
  ): Promise<MetaRecordResult>;
}

// api -------------------------------------------------------------------------

export const StoreService = defineService<StoreServiceDeps, StoreServiceApi>({
  name: 'store',
  defaults: () => ({
    resolveHome,
  }),
  create: ({ deps, logger }) => ({
    paths: (home) => resolveHomePaths(home ?? deps.resolveHome()),
    detectLegacyLayout: (home) => detectLegacyLayout(home ?? deps.resolveHome()),

    async ensureHome(opts) {
      await ensureHome(opts);
      logger.debug('store.home.ensured', { home: deps.resolveHome() });
    },

    detectHomeVersionStatus: (opts) => detectHomeVersionStatus({ home: deps.resolveHome(), ...opts }),
    assertHomeCurrent: (opts) => assertHomeCurrent({ home: deps.resolveHome(), ...opts }),

    async runMigrations(opts) {
      const res = await runMigrations({ home: deps.resolveHome(), ...opts });
      logger.debug('store.migrations.run', {
        dryRun: Boolean(opts?.dryRun),
        fromVersion: res.fromVersion,
        toVersion: res.toVersion,
        stepsCount: res.steps.length,
      });
      return res;
    },

    async readRegistry(home) {
      const reg = await readRegistry(home ?? deps.resolveHome());
      logger.debug('store.registry.read', { count: reg.wikis.length });
      return reg;
    },

    async writeRegistry(registry, home) {
      await writeRegistry(registry, home ?? deps.resolveHome());
      logger.debug('store.registry.written', { count: registry.wikis.length });
    },

    async registerWiki(entry, home) {
      await registerWiki(entry, home ?? deps.resolveHome());
      logger.debug('store.wiki.registered', { slug: entry.slug, writable: entry.writable, managed: entry.managed });
    },

    async unregisterWiki(slug, home) {
      await unregisterWiki(slug, home ?? deps.resolveHome());
      logger.debug('store.wiki.unregistered', { slug });
    },

    buildArticleTree: (relPaths) => buildArticleTree(relPaths),
    listArticleTree: (wiki, prefix) => listArticleTree(wiki, prefix),
    readArticle: (wiki, slug) => readArticle(wiki, slug),
    wikiMeta: (wikiDirPath) => wikiMeta(wikiDirPath),

    async createArticle(opts) {
      const created = await createArticle({ ...opts, tags: opts.tags ?? [] });
      logger.debug('store.article.created', { path: created.path });
      return created;
    },

    updateArticle: (target, updates) => updateArticle(target, updates),
    updateArticleBody: (target, body) => updateArticleBody(target, body),
    setArticleMeta: (target, patch) => setArticleMeta(target, patch),
    addTags: (target, tags) => addTags(target, tags),
    removeTags: (target, tags) => removeTags(target, tags),
    setTags: (target, tags) => setTags(target, tags),

    async removeArticle(target) {
      const removed = await removeArticle(target);
      logger.debug('store.article.removed', { target, removed });
      return removed;
    },

    ensureWikiMeta: (entry) => ensureWikiMeta(entry),
    ensureArticleMeta: (entry, articlePath) => ensureArticleMeta(entry, articlePath),
    initMeta: (entries) => initMeta(entries),
    reindexMeta: (wikiOrEntries) => reindexMeta(wikiOrEntries),

    async createMetaRecord(entry, target, kind, content, opts) {
      const rec = await createMetaRecord(entry, target, kind, content, opts);
      logger.debug('store.meta.created', { wiki: entry.slug, kind, path: rec.path });
      return rec;
    },

    async deprecateMetaRecord(entry, recordRelPath, opts) {
      const rec = await deprecateMetaRecord(entry, recordRelPath, opts);
      logger.debug('store.meta.deprecated', { wiki: entry.slug, recordRelPath, supersededBy: opts?.supersededBy });
      return rec;
    },
  }),
});
