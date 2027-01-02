/**
 * `ArticleService`: DI-friendly domain service for article discovery,
 * Markdown/frontmatter reading, directory article CRUD, and tag management.
 *
 * Keeps article parsing and content mutations cleanly separated from `StoreService`.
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
import type { Article, ArticleContent, ArticleNode, Audience, PublishStatus } from '../types';

// types -----------------------------------------------------------------------

export type ArticleServiceDeps = BaseServiceDeps;

export interface ArticleServiceApi {
  buildTree(relPaths: string[]): ArticleNode[];
  listTree(wiki: string, prefix?: string): Promise<ArticleNode[]>;
  read(wiki: string, slug: string): Promise<ArticleContent>;
  wikiMeta(wikiDirPath: string): Promise<{ title?: string; audience?: Audience; status?: PublishStatus }>;
  create(opts: {
    target: string;
    body?: string;
    tags?: string[];
    audience?: Audience;
    status?: PublishStatus;
  }): Promise<Article>;
  update(target: string, updates: ArticleUpdates): Promise<Article>;
  updateBody(target: string, body: string): Promise<Article>;
  setMeta(target: string, patch: Partial<ArticleUpdates>): Promise<Article>;
  addTags(target: string, tags: string[]): Promise<Article>;
  removeTags(target: string, tags: string[]): Promise<Article>;
  setTags(target: string, tags: string[]): Promise<Article>;
  remove(target: string): Promise<string>;
}

// api -------------------------------------------------------------------------

export const ArticleService = defineService<ArticleServiceDeps, ArticleServiceApi>({
  name: 'articles',
  defaults: () => ({}),
  create: ({ logger }) => ({
    buildTree: (relPaths) => buildArticleTree(relPaths),
    listTree: (wiki, prefix) => listArticleTree(wiki, prefix),
    read: (wiki, slug) => readArticle(wiki, slug),
    wikiMeta: (wikiDirPath) => wikiMeta(wikiDirPath),

    async create(opts) {
      const created = await createArticle({ ...opts, tags: opts.tags ?? [] });
      logger.debug('article.created', { path: created.path });
      return created;
    },

    async update(target, updates) {
      const updated = await updateArticle(target, updates);
      logger.debug('article.updated', { target, path: updated.path });
      return updated;
    },

    async updateBody(target, body) {
      const updated = await updateArticleBody(target, body);
      logger.debug('article.body.updated', { target, path: updated.path });
      return updated;
    },

    setMeta: (target, patch) => setArticleMeta(target, patch),
    addTags: (target, tags) => addTags(target, tags),
    removeTags: (target, tags) => removeTags(target, tags),
    setTags: (target, tags) => setTags(target, tags),

    async remove(target) {
      const removed = await removeArticle(target);
      logger.debug('article.removed', { target, removed });
      return removed;
    },
  }),
});
