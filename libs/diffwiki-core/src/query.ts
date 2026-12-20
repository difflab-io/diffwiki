/**
 * Search query routing.
 *
 * `query()` is the primary search entry point. It resolves the search engine
 * (explicit opt, config default, first enabled plugin, or native BM25), runs
 * the search, and falls back to native on plugin failure. Supports wiki slug
 * filtering and optional path-prefix filtering inside wikis.
 *
 * @module
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import type { Dirent } from 'node:fs';
import { rankDocs, tokenize, type RankableFields } from './bm25';
import { readConfig, showSystemEnabled } from './config';
import { WikiNotFoundError } from './errors';
import { parseArticle } from './frontmatter';
import { getLogger } from './logger';
import { loadSearchProvider } from './plugins/host';
import { listEnabledPlugins } from './plugins/registry';
import { NATIVE_ENGINE, type QueryHit, type QueryOptions, type WikiEntry } from './types';
import { listWikis } from './wikis';

// types -----------------------------------------------------------------------

export interface SearchOutcome {
  /** The hits to display (from the engine, or from native on fallback). */
  hits: QueryHit[];
  /** The engine that was resolved and attempted (may differ from what produced `hits`). */
  engine: string;
  /** True when native BM25 produced `hits` because the engine failed/was unavailable. */
  fellBackToNative: boolean;
  /** The captured failure message from the engine, when it errored. */
  error?: string;
}

interface DocEntry {
  wikiSlug: string;
  filePath: string;
  title: string;
  tags: string[];
  fields: RankableFields;
}

// api -------------------------------------------------------------------------

const log = getLogger('query');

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
      const fallbackTitle = path.basename(full).replace(/\.mdx?$/, '');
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

export async function resolveDefaultSearchMode(): Promise<{ engine: string; type: string }> {
  const config = await readConfig();
  const enabled = await listEnabledPlugins('search');
  const configured = config.defaultSearch?.split(':')[0];
  const configuredType = config.defaultSearch?.split(':')[1];

  let engine = NATIVE_ENGINE;
  if (configured && enabled.some((p) => p.name === configured)) engine = configured;
  else if (enabled.length > 0) engine = enabled[0].name;

  if (engine === NATIVE_ENGINE) return { engine, type: 'basic' };

  const record = enabled.find((p) => p.name === engine);
  const searchTypes = record?.capabilities?.searchTypes ?? [];
  if (searchTypes.length === 0) return { engine: NATIVE_ENGINE, type: 'basic' };

  if (configuredType && searchTypes.includes(configuredType)) {
    return { engine, type: configuredType };
  }
  return { engine, type: searchTypes[0] };
}

export async function search(term: string, opts?: QueryOptions): Promise<SearchOutcome> {
  const wikis = await listWikis();
  const wanted = normalizeWikis(opts?.wiki);
  for (const s of wanted) {
    if (!wikis.some((w) => w.slug === s)) throw new WikiNotFoundError(s);
  }
  const showSystem = opts?.showSystem ?? (await showSystemEnabled());
  const hideSystem = !showSystem && wanted.length === 0;
  const searchable = hideSystem ? wikis.filter((w) => w.audience !== 'system') : wikis;
  const systemWikis = new Set(wikis.filter((w) => w.audience === 'system').map((w) => w.slug));
  const wikiBySlug = new Map(wikis.map((w) => [w.slug, w]));
  const normPrefix = normalizePrefix(opts?.prefix);

  const filterHits = (hits: QueryHit[]): QueryHit[] =>
    hits.filter((h) => {
      if (wanted.length > 0 && !wanted.includes(h.wiki)) return false;
      if (normPrefix) {
        const entry = wikiBySlug.get(h.wiki);
        if (!entry || !matchesPrefix(entry.path, h.path, normPrefix)) return false;
      }
      return true;
    });

  const engine = opts?.engine ?? (await resolveDefaultEngine());
  log.debug(`resolved search engine "${engine}"`);
  if (engine === NATIVE_ENGINE) {
    const hits = await nativeSearch(term, searchable, opts?.wiki, hideSystem, opts?.prefix);
    return { hits, engine, fellBackToNative: false };
  }
  const provider = await loadSearchProvider(engine);
  if (!provider) {
    const error = `no provider found for engine "${engine}"`;
    log.warn(`engine "${engine}" unavailable, falling back to native: ${error}`);
    const hits = await nativeSearch(term, searchable, opts?.wiki, hideSystem, opts?.prefix);
    return { hits, engine, fellBackToNative: true, error };
  }
  try {
    const providerOpts: QueryOptions = {
      ...opts,
      wiki: wanted.length === 1 ? wanted[0] : undefined,
      prefix: normPrefix || undefined,
    };
    const raw = filterHits(await provider.handleSearch(term, searchable, providerOpts));
    const hits = hideSystem ? await dropSystemHits(raw.filter((h) => !systemWikis.has(h.wiki))) : raw;
    return { hits, engine, fellBackToNative: false };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.warn(`engine "${engine}" failed, falling back to native: ${message}`);
    const hits = await nativeSearch(term, searchable, opts?.wiki, hideSystem, opts?.prefix);
    return { hits, engine, fellBackToNative: true, error: message };
  }
}

export async function query(term: string, opts?: QueryOptions): Promise<QueryHit[]> {
  return (await search(term, opts)).hits;
}

// helpers ---------------------------------------------------------------------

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
    } else if (entry.isFile() && /\.mdx?$/.test(entry.name)) {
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

async function resolveDefaultEngine(): Promise<string> {
  const config = await readConfig();
  const enabled = await listEnabledPlugins('search');
  const configured = config.defaultSearch?.split(':')[0];
  if (configured && enabled.some((p) => p.name === configured)) return configured;
  if (enabled.length > 0) return enabled[0].name;
  return NATIVE_ENGINE;
}

async function dropSystemHits(hits: QueryHit[]): Promise<QueryHit[]> {
  const kept: QueryHit[] = [];
  for (const hit of hits) {
    try {
      if (parseArticle(await fs.readFile(hit.path, 'utf8')).audience === 'system') continue;
    } catch {
      /* unreadable — keep it rather than silently drop */
    }
    kept.push(hit);
  }
  return kept;
}
