/**
 * Built-in native BM25 search and publishable static search index builder.
 *
 * @module
 */

import fs from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import path from 'node:path';
import {
  findWiki,
  listArticleTree,
  listWikis,
  parseArticle,
  wikiMeta,
  WikiNotFoundError,
  type ArticleNode,
  type QueryHit,
  type WikiEntry,
} from 'diffwiki-core';
import { rankDocs, tokenize, type RankableFields, type SearchDoc } from './bm25';
import { defineSearchProvider } from './provider';
import type { PublishableSearchIndexOptions } from './types';

// types -----------------------------------------------------------------------

interface DocEntry {
  wikiSlug: string;
  filePath: string;
  title: string;
  tags: string[];
  fields: RankableFields;
}

// api -------------------------------------------------------------------------

/** Run zero-dependency BM25 search across Markdown files in `wikis`. */
export async function nativeSearch(
  term: string,
  wikis: WikiEntry[],
  wiki?: string | string[],
  hideSystem = false,
  prefix?: string,
): Promise<QueryHit[]> {
  let targets = wikis;
  const slugs = normalizeWikis(wiki);
  if (slugs.length > 0) {
    for (const s of slugs) {
      if (!wikis.some((w) => w.slug === s)) throw new WikiNotFoundError(s);
    }
    const wanted = new Set(slugs);
    targets = wikis.filter((w) => wanted.has(w.slug));
  }

  const normPrefix = normalizePrefix(prefix);
  const docs: DocEntry[] = [];
  for (const entry of targets) {
    for (const full of await collectMarkdownFiles(entry.path)) {
      if (normPrefix && !matchesPrefix(entry.path, full, normPrefix)) continue;
      const fallbackTitle = fallbackTitleFromPath(entry.path, full, entry.title ?? entry.slug);
      let title = fallbackTitle;
      let tags: string[] = [];
      let body = '';
      try {
        const parsed = parseArticle(await fs.readFile(full, 'utf8'));
        if (hideSystem && parsed.audience === 'system') continue;
        if (parsed.title) title = parsed.title;
        tags = parsed.tags;
        body = parsed.body;
      } catch {
        /* keep the filename fallback */
      }
      docs.push({
        wikiSlug: entry.slug,
        filePath: full,
        title,
        tags,
        fields: {
          title: tokenize(title),
          tags: tokenize(tags.join(' ')),
          wiki: tokenize(entry.slug),
          body: tokenize(body),
        },
      });
    }
  }

  return rankDocs(term, docs).map((d) => ({
    wiki: d.wikiSlug,
    path: d.filePath,
    title: d.title,
    tags: d.tags,
    ...(d.score === undefined ? {} : { score: d.score }),
  }));
}

/** Build the serializable search index for one wiki or all visible wikis. */
export async function buildSearchIndex(wiki?: string): Promise<SearchDoc[]> {
  const include = wiki ? new Set([wiki]) : undefined;
  return buildPublishableSearchIndex({ include });
}

/**
 * Build the publishable search index (`SearchDoc[]`) respecting wiki selection
 * and static audience/draft filtering.
 */
export async function buildPublishableSearchIndex(opts: PublishableSearchIndexOptions = {}): Promise<SearchDoc[]> {
  const staticMode = opts.staticMode ?? process.env.DIFFWIKI_STATIC === '1';
  const all = await listWikis();
  const entries = opts.include ? all.filter((w) => opts.include?.has(w.slug)) : all;
  const out: SearchDoc[] = [];

  for (const e of entries) {
    try {
      const entry = await findWiki(e.slug);
      const wikiDir = path.resolve(entry?.path ?? e.path);
      if (entry?.audience === 'system') continue;
      if (staticMode) {
        const wm = await wikiMeta(wikiDir);
        if (wm.audience === 'private' || wm.status === 'draft') continue;
      }
      await flatten(e.slug, wikiDir, await listArticleTree(e.slug), staticMode, out);
    } catch {
      /* skip wikis whose content dir is missing or unreadable */
    }
  }
  return out;
}

/** Built-in BM25 search provider (always available, zero external binaries). */
export const bm25SearchProvider = defineSearchProvider({
  name: 'native',
  types: ['basic'],
  modeLabels: { basic: 'native · bm25' },
  isAvailable: async () => true,
  search: (term, wikis, opts) => nativeSearch(term, wikis, opts?.wiki, opts?.showSystem === false, opts?.prefix),
  checkHealth: async () => [{ level: 'ok', message: 'search engine "native": built-in BM25 ready' }],
});

/** Alias for `bm25SearchProvider` matching its canonical `'native'` engine name. */
export const nativeSearchProvider = bm25SearchProvider;

// helpers ---------------------------------------------------------------------

const INDEX_RE = /^(index|readme)\.mdx?$/i;

function fallbackTitleFromPath(wikiRoot: string, filePath: string, wikiTitle: string): string {
  const relDir = path.relative(path.resolve(wikiRoot), path.dirname(path.resolve(filePath)));
  if (!relDir || relDir === '.' || relDir.startsWith('..')) return wikiTitle;
  return path.basename(relDir);
}

async function collectMarkdownFiles(dir: string): Promise<string[]> {
  let entries: Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectMarkdownFiles(full)));
    } else if (entry.isFile() && INDEX_RE.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

function normalizeWikis(wiki?: string | string[]): string[] {
  if (wiki === undefined) return [];
  const slugs = Array.isArray(wiki) ? wiki : [wiki];
  return slugs.map((s) => s.trim()).filter(Boolean);
}

function normalizePrefix(prefix?: string): string {
  if (!prefix) return '';
  return prefix
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
}

function matchesPrefix(wikiRoot: string, filePath: string, normPrefix: string): boolean {
  const rel = path.relative(path.resolve(wikiRoot), path.resolve(filePath)).split(path.sep).join('/');
  if (rel.startsWith('..')) return false;
  return rel === normPrefix || rel.startsWith(`${normPrefix}/`);
}

async function readArticleParts(wikiDir: string, slug: string): Promise<{ tags: string[]; body: string } | null> {
  const articleDir = slug ? path.join(wikiDir, slug) : wikiDir;
  for (const name of ['index.mdx', 'index.md', 'README.mdx', 'README.md']) {
    try {
      const parsed = parseArticle(await fs.readFile(path.join(articleDir, name), 'utf8'));
      return { tags: parsed.tags, body: parsed.body };
    } catch {
      /* try next index filename */
    }
  }
  return null;
}

async function flatten(
  wiki: string,
  wikiDir: string,
  nodes: ArticleNode[],
  staticMode: boolean,
  out: SearchDoc[],
): Promise<void> {
  for (const n of nodes) {
    if (n.audience === 'system') continue;
    if (staticMode && (n.audience === 'private' || n.status === 'draft')) continue;
    if (n.slug) {
      const parts = await readArticleParts(wikiDir, n.slug);
      if (parts) {
        const title = n.title ?? n.name;
        out.push({
          wiki,
          slug: n.slug,
          title,
          tags: parts.tags,
          fields: {
            title: tokenize(title),
            tags: tokenize(parts.tags.join(' ')),
            wiki: tokenize(wiki),
            body: tokenize(parts.body),
          },
        });
      }
    }
    if (n.children) await flatten(wiki, wikiDir, n.children, staticMode, out);
  }
}
