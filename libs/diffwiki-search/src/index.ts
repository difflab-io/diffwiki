/**
 * diffwiki-search -- unified search library.
 *
 * Owns BM25 ranking, publishable static index generation, and direct search
 * providers (`native`, `ripgrep`, `qmd`) unified behind `defineSearchProvider`.
 *
 * @module
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import {
  getLogger,
  listWikis,
  parseArticle,
  readConfig,
  showSystemEnabled,
  WikiNotFoundError,
  type Diagnostic,
  type QueryHit,
  type QueryOptions,
  type WikiEntry,
} from 'diffwiki-core';
import { bm25SearchProvider } from './native';
import type { SearchProvider } from './provider';
import { qmdSearchProvider } from './qmd/engine';
import { ripgrepSearchProvider } from './ripgrep';
import type { IndexOutcome, SearchEngineName, SearchMode, SearchOutcome } from './types';

// types -----------------------------------------------------------------------

export type { RankableFields, SearchDoc } from './bm25';
export type { SearchProvider } from './provider';
export type {
  IndexOutcome,
  PublishableSearchIndexOptions,
  SearchEngineName,
  SearchExpansion,
  SearchMode,
  SearchOutcome,
} from './types';
export type { QmdEngineDeps } from './qmd/engine';
export type { RipgrepDeps } from './ripgrep';

type BuiltinSearchProvider = SearchProvider<SearchEngineName>;

interface SearchScope {
  wikis: WikiEntry[];
  wanted: string[];
  hideSystem: boolean;
  searchable: WikiEntry[];
  systemWikis: Set<string>;
  normPrefix: string;
}

type ProviderResolution = { ok: true; provider: BuiltinSearchProvider; type?: string } | { ok: false; error: string };

// api -------------------------------------------------------------------------

export { rankDocs, tokenize } from './bm25';
export { defineSearchProvider } from './provider';
export {
  bm25SearchProvider,
  buildPublishableSearchIndex,
  buildSearchIndex,
  nativeSearch,
  nativeSearchProvider,
} from './native';
export { checkRipgrepHealth, fzfOnPath, rgOnPath, ripgrepSearchProvider, searchRipgrep } from './ripgrep';
export { checkQmdHealth, indexQmd, parseQmdStatus, qmdSearchProvider, searchQmd } from './qmd/engine';
export { qmdOnPath, resetQmdResolution } from './qmd/qmd';
export { bodyPreview, enrichHits, previewFromMarkdown, rowsToHits, sanitizeSnippet, splitQmdPath } from './qmd/snippet';
export { blankFrontmatter, contextText, parseArticleMeta } from './qmd/stripped';

/** Ordered list of all built-in search providers (`native` is always first). */
export const SEARCH_PROVIDERS: readonly BuiltinSearchProvider[] = Object.freeze([
  bm25SearchProvider,
  ripgrepSearchProvider,
  qmdSearchProvider,
]);

/** Normalize engine identifiers using provider names and legacy aliases. */
export function normalizeEngineName(raw?: string): SearchEngineName | undefined {
  return findProvider(raw)?.name;
}

/** Return all search modes available in the current environment (`native` is always first). */
export async function listSearchModes(): Promise<SearchMode[]> {
  const availability = await Promise.all(SEARCH_PROVIDERS.map((p) => p.isAvailable()));
  const modes: SearchMode[] = [];
  for (let i = 0; i < SEARCH_PROVIDERS.length; i++) {
    if (!availability[i]) continue;
    const provider = SEARCH_PROVIDERS[i];
    for (const type of provider.types) {
      modes.push({
        engine: provider.name,
        type,
        label: formatModeLabel(provider, type),
        available: true,
      });
    }
  }
  return modes;
}

/** Resolve the default `{ engine, type }` from config and provider availability. */
export async function resolveDefaultSearchMode(): Promise<{ engine: SearchEngineName; type: string }> {
  const fallback = { engine: bm25SearchProvider.name, type: bm25SearchProvider.types[0] };
  const config = await readConfig();
  const raw = config.defaultSearch?.trim();
  if (!raw) return fallback;

  const [rawEngine, rawType] = raw.split(':');
  const provider = findProvider(rawEngine);
  if (!provider || !(await provider.isAvailable())) return fallback;

  const type = rawType && provider.types.includes(rawType) ? rawType : provider.types[0];
  return { engine: provider.name, type };
}

/**
 * Primary search entry point. Routes through `SEARCH_PROVIDERS`, applies
 * wiki/prefix/audience filtering, and falls back to `bm25SearchProvider` on failure.
 */
export async function search(term: string, opts?: QueryOptions): Promise<SearchOutcome> {
  const scope = await resolveSearchScope(opts);
  const resolved = await resolveRequestedProvider(opts);

  if (!resolved.ok) {
    log.warn('unknown search engine requested; falling back to native', { engine: opts?.engine });
    const hits = await runNativeFallback(term, scope, opts);
    return { hits, engine: bm25SearchProvider.name, fellBackToNative: true, error: resolved.error };
  }

  log.debug('resolved search engine', {
    engine: resolved.provider.name,
    type: resolved.type ?? 'default',
    wikis: scope.searchable.length,
  });

  return executeProviderSearch(resolved.provider, resolved.type, term, scope, opts);
}

/** Convenience wrapper returning only ranked hits. */
export async function query(term: string, opts?: QueryOptions): Promise<QueryHit[]> {
  return (await search(term, opts)).hits;
}

/** Rebuild the index for index-backed providers (those implementing `index()`). */
export async function indexWikis(opts: { embed?: boolean; engine?: SearchEngineName } = {}): Promise<IndexOutcome> {
  const engine = opts.engine ?? (await resolveDefaultSearchMode()).engine;
  const provider = findProvider(engine);
  if (!provider?.index) {
    return {
      engine,
      indexed: 0,
      skippedReason: `search engine "${engine}" does not require an index`,
    };
  }
  const wikis = await listWikis();
  const { indexed } = await provider.index(wikis, { embed: opts.embed });
  return { engine: provider.name, indexed };
}

/** Collect health diagnostics across all `SEARCH_PROVIDERS` and validate `defaultSearch`. */
export async function checkSearchHealth(): Promise<Diagnostic[]> {
  const [providerDiags, config] = await Promise.all([
    Promise.all(SEARCH_PROVIDERS.map((p) => p.checkHealth())),
    readConfig(),
  ]);
  const out: Diagnostic[] = providerDiags.flat();

  if (config.defaultSearch) {
    const provider = findProvider(config.defaultSearch);
    if (!provider) {
      out.push({
        level: 'warn',
        message: `defaultSearch "${config.defaultSearch}" is not a recognized engine (${supportedEngineNames()}) — using native`,
      });
    } else if (!(await provider.isAvailable())) {
      out.push({
        level: 'warn',
        message: `defaultSearch "${provider.name}" is configured, but ${provider.name} is not available — using native`,
      });
    }
  }
  return out;
}

// helpers ---------------------------------------------------------------------

const log = getLogger('search');

function findProvider(raw?: string): BuiltinSearchProvider | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().toLowerCase().split(':')[0];
  if (!cleaned) return undefined;
  return SEARCH_PROVIDERS.find(
    (p) => p.name.toLowerCase() === cleaned || (p.aliases?.some((a) => a.toLowerCase() === cleaned) ?? false),
  );
}

function formatModeLabel(provider: SearchProvider, type: string): string {
  return provider.modeLabels?.[type] ?? `${provider.name} · ${type}`;
}

function supportedEngineNames(): string {
  return SEARCH_PROVIDERS.map((p) => p.name).join(', ');
}

async function resolveSearchScope(opts?: QueryOptions): Promise<SearchScope> {
  const wikis = await listWikis();
  const wanted = normalizeWikis(opts?.wiki);
  for (const s of wanted) {
    if (!wikis.some((w) => w.slug === s)) throw new WikiNotFoundError(s);
  }

  const showSystem = opts?.showSystem ?? (await showSystemEnabled());
  const hideSystem = !showSystem && wanted.length === 0;
  const searchable = hideSystem ? wikis.filter((w) => w.audience !== 'system') : wikis;
  const systemWikis = new Set(wikis.filter((w) => w.audience === 'system').map((w) => w.slug));
  const normPrefix = normalizePrefix(opts?.prefix);
  return { wikis, wanted, hideSystem, searchable, systemWikis, normPrefix };
}

async function resolveRequestedProvider(opts?: QueryOptions): Promise<ProviderResolution> {
  if (opts?.engine) {
    const provider = findProvider(opts.engine);
    if (!provider) {
      return {
        ok: false,
        error: `unknown search engine "${opts.engine}" (supported: ${supportedEngineNames()})`,
      };
    }
    return { ok: true, provider, type: opts.type };
  }

  const resolvedDefault = await resolveDefaultSearchMode();
  const provider = findProvider(resolvedDefault.engine) ?? bm25SearchProvider;
  return { ok: true, provider, type: opts?.type ?? resolvedDefault.type };
}

async function runNativeFallback(term: string, scope: SearchScope, opts?: QueryOptions): Promise<QueryHit[]> {
  return bm25SearchProvider.search(term, scope.searchable, {
    ...opts,
    showSystem: !scope.hideSystem,
  });
}

async function executeProviderSearch(
  provider: BuiltinSearchProvider,
  type: string | undefined,
  term: string,
  scope: SearchScope,
  opts?: QueryOptions,
): Promise<SearchOutcome> {
  if (provider === bm25SearchProvider) {
    const hits = await runNativeFallback(term, scope, opts);
    return { hits, engine: provider.name, fellBackToNative: false };
  }

  try {
    if (!(await provider.isAvailable())) {
      throw new Error(`${provider.name} is not available on PATH`);
    }
    const providerOpts: QueryOptions = {
      ...opts,
      type,
      wiki: scope.wanted.length === 1 ? scope.wanted[0] : undefined,
      prefix: scope.normPrefix || undefined,
      showSystem: !scope.hideSystem,
    };
    const raw = await provider.search(term, scope.searchable, providerOpts);
    const scoped = filterHits(raw, scope.wikis, scope.wanted, scope.normPrefix);
    const hits = scope.hideSystem ? await dropSystemHits(scoped.filter((h) => !scope.systemWikis.has(h.wiki))) : scoped;
    return { hits, engine: provider.name, fellBackToNative: false };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.warn('search engine failed; falling back to native BM25', { engine: provider.name, error: message });
    const hits = await runNativeFallback(term, scope, opts);
    return { hits, engine: provider.name, fellBackToNative: true, error: message };
  }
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

function filterHits(hits: QueryHit[], wikis: WikiEntry[], wanted: string[], normPrefix: string): QueryHit[] {
  const wikiBySlug = new Map(wikis.map((w) => [w.slug, w]));
  return hits.filter((h) => {
    if (wanted.length > 0 && !wanted.includes(h.wiki)) return false;
    if (normPrefix) {
      const entry = wikiBySlug.get(h.wiki);
      if (!entry || !matchesPrefix(entry.path, h.path, normPrefix)) return false;
    }
    return true;
  });
}

async function dropSystemHits(hits: QueryHit[]): Promise<QueryHit[]> {
  const kept: QueryHit[] = [];
  for (const hit of hits) {
    try {
      if (parseArticle(await fs.readFile(hit.path, 'utf8')).audience === 'system') continue;
    } catch {
      /* unreadable; keep rather than silently drop */
    }
    kept.push(hit);
  }
  return kept;
}
