/**
 * diffwiki-search -- unified search library.
 *
 * Owns BM25 ranking, publishable static index generation, and direct search
 * backends (`native`, `ripgrep`, `qmd`) without a dynamic plugin protocol.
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
import { nativeSearch } from './native';
import { checkQmdHealth, indexQmd, searchQmd } from './qmd/engine';
import { qmdOnPath } from './qmd/qmd';
import { checkRipgrepHealth, rgOnPath, searchRipgrep } from './ripgrep';
import type { IndexOutcome, SearchEngineName, SearchMode, SearchOutcome } from './types';

// types -----------------------------------------------------------------------

export type { RankableFields, SearchDoc } from './bm25';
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

interface SearchScope {
  wikis: WikiEntry[];
  wanted: string[];
  hideSystem: boolean;
  searchable: WikiEntry[];
  systemWikis: Set<string>;
  normPrefix: string;
}

type EngineResolution = { ok: true; engine: SearchEngineName; type?: string } | { ok: false; error: string };

// api -------------------------------------------------------------------------

export { rankDocs, tokenize } from './bm25';
export { buildPublishableSearchIndex, buildSearchIndex, nativeSearch } from './native';
export { checkRipgrepHealth, fzfOnPath, rgOnPath, searchRipgrep } from './ripgrep';
export { checkQmdHealth, indexQmd, parseQmdStatus, searchQmd } from './qmd/engine';
export { qmdOnPath, resetQmdResolution } from './qmd/qmd';
export { bodyPreview, enrichHits, previewFromMarkdown, rowsToHits, sanitizeSnippet, splitQmdPath } from './qmd/snippet';
export { blankFrontmatter, contextText, parseArticleMeta } from './qmd/stripped';

const log = getLogger('search');

const ENGINE_TYPES: Record<SearchEngineName, readonly string[]> = {
  native: ['basic'],
  ripgrep: ['fuzzy'],
  qmd: ['keyword', 'semantic', 'hybrid'],
};

/** Normalize engine identifiers, mapping legacy `diffwiki-qmd` and `diffwiki-ripgrep` names. */
export function normalizeEngineName(raw?: string): SearchEngineName | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().toLowerCase().split(':')[0];
  if (cleaned === 'native') return 'native';
  if (cleaned === 'ripgrep' || cleaned === 'diffwiki-ripgrep') return 'ripgrep';
  if (cleaned === 'qmd' || cleaned === 'diffwiki-qmd') return 'qmd';
  return undefined;
}

/** Return all search modes available in the current environment (`native` is always first). */
export async function listSearchModes(): Promise<SearchMode[]> {
  const modes: SearchMode[] = [{ engine: 'native', type: 'basic', label: 'native · bm25', available: true }];
  const [hasRg, hasQmd] = await Promise.all([rgOnPath(), qmdOnPath()]);
  if (hasRg) {
    modes.push({ engine: 'ripgrep', type: 'fuzzy', label: 'ripgrep · fuzzy', available: true });
  }
  if (hasQmd) {
    for (const t of ENGINE_TYPES.qmd) {
      modes.push({ engine: 'qmd', type: t, label: `qmd · ${t}`, available: true });
    }
  }
  return modes;
}

/** Resolve the default `{ engine, type }` from config and installed binaries. */
export async function resolveDefaultSearchMode(): Promise<{ engine: SearchEngineName; type: string }> {
  const config = await readConfig();
  const raw = config.defaultSearch?.trim();
  if (!raw) return { engine: 'native', type: 'basic' };

  const [rawEngine, rawType] = raw.split(':');
  const engine = normalizeEngineName(rawEngine);
  if (!engine || engine === 'native') return { engine: 'native', type: 'basic' };

  const available = engine === 'ripgrep' ? await rgOnPath() : await qmdOnPath();
  if (!available) return { engine: 'native', type: 'basic' };

  const supported = ENGINE_TYPES[engine];
  const type = rawType && supported.includes(rawType) ? rawType : supported[0];
  return { engine, type };
}

/**
 * Primary search entry point. Routes to `native`, `ripgrep`, or `qmd`, applies
 * wiki/prefix/audience filtering, and falls back to native BM25 on failure.
 */
export async function search(term: string, opts?: QueryOptions): Promise<SearchOutcome> {
  const scope = await resolveSearchScope(opts);
  const resolved = await resolveRequestedEngine(opts);

  if (!resolved.ok) {
    log.warn('unknown search engine requested; falling back to native', { engine: opts?.engine });
    const hits = await nativeSearch(term, scope.searchable, opts?.wiki, scope.hideSystem, opts?.prefix);
    return { hits, engine: 'native', fellBackToNative: true, error: resolved.error };
  }

  log.debug('resolved search engine', {
    engine: resolved.engine,
    type: resolved.type ?? 'default',
    wikis: scope.searchable.length,
  });

  if (resolved.engine === 'native') {
    const hits = await nativeSearch(term, scope.searchable, opts?.wiki, scope.hideSystem, opts?.prefix);
    return { hits, engine: 'native', fellBackToNative: false };
  }

  return executeExternalSearch(resolved.engine, resolved.type, term, scope, opts);
}

/** Convenience wrapper returning only ranked hits. */
export async function query(term: string, opts?: QueryOptions): Promise<QueryHit[]> {
  return (await search(term, opts)).hits;
}

/** Rebuild the index for index-backed engines (`qmd`). */
export async function indexWikis(opts: { embed?: boolean; engine?: SearchEngineName } = {}): Promise<IndexOutcome> {
  const engine = opts.engine ?? (await resolveDefaultSearchMode()).engine;
  if (engine !== 'qmd') {
    return {
      engine,
      indexed: 0,
      skippedReason: `search engine "${engine}" does not require an index`,
    };
  }
  const wikis = await listWikis();
  const { indexed } = await indexQmd(wikis, { embed: opts.embed });
  return { engine: 'qmd', indexed };
}

/** Collect health diagnostics for all built-in search engines and `defaultSearch`. */
export async function checkSearchHealth(): Promise<Diagnostic[]> {
  const out: Diagnostic[] = [{ level: 'ok', message: 'search engine "native": built-in BM25 ready' }];
  const [rgDiags, qmdDiags, config] = await Promise.all([checkRipgrepHealth(), checkQmdHealth(), readConfig()]);
  out.push(...rgDiags, ...qmdDiags);

  if (config.defaultSearch) {
    const engine = normalizeEngineName(config.defaultSearch);
    if (!engine) {
      out.push({
        level: 'warn',
        message: `defaultSearch "${config.defaultSearch}" is not a recognized engine (native, ripgrep, qmd) — using native`,
      });
    } else if (engine === 'ripgrep' && !(await rgOnPath())) {
      out.push({
        level: 'warn',
        message: 'defaultSearch "ripgrep" is configured, but rg is not on PATH — using native',
      });
    } else if (engine === 'qmd' && !(await qmdOnPath())) {
      out.push({ level: 'warn', message: 'defaultSearch "qmd" is configured, but qmd is not on PATH — using native' });
    }
  }
  return out;
}

// helpers ---------------------------------------------------------------------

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

async function resolveRequestedEngine(opts?: QueryOptions): Promise<EngineResolution> {
  const requested = opts?.engine ? normalizeEngineName(opts.engine) : undefined;
  if (opts?.engine && !requested) {
    return {
      ok: false,
      error: `unknown search engine "${opts.engine}" (supported: native, ripgrep, qmd)`,
    };
  }
  const resolvedDefault = requested ? undefined : await resolveDefaultSearchMode();
  const engine: SearchEngineName = requested ?? resolvedDefault?.engine ?? 'native';
  const type = opts?.type ?? resolvedDefault?.type;
  return { ok: true, engine, type };
}

async function executeExternalSearch(
  engine: Exclude<SearchEngineName, 'native'>,
  type: string | undefined,
  term: string,
  scope: SearchScope,
  opts?: QueryOptions,
): Promise<SearchOutcome> {
  try {
    const engineOpts: QueryOptions = {
      ...opts,
      type,
      wiki: scope.wanted.length === 1 ? scope.wanted[0] : undefined,
      prefix: scope.normPrefix || undefined,
    };
    const raw =
      engine === 'ripgrep'
        ? await runRipgrepChecked(term, scope.searchable, engineOpts)
        : await runQmdChecked(term, scope.searchable, engineOpts);
    const scoped = filterHits(raw, scope.wikis, scope.wanted, scope.normPrefix);
    const hits = scope.hideSystem ? await dropSystemHits(scoped.filter((h) => !scope.systemWikis.has(h.wiki))) : scoped;
    return { hits, engine, fellBackToNative: false };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.warn('search engine failed; falling back to native BM25', { engine, error: message });
    const hits = await nativeSearch(term, scope.searchable, opts?.wiki, scope.hideSystem, opts?.prefix);
    return { hits, engine, fellBackToNative: true, error: message };
  }
}

async function runRipgrepChecked(term: string, wikis: WikiEntry[], opts: QueryOptions): Promise<QueryHit[]> {
  if (!(await rgOnPath())) {
    throw new Error('ripgrep (rg) not found on PATH');
  }
  return searchRipgrep(term, wikis, opts);
}

async function runQmdChecked(term: string, wikis: WikiEntry[], opts: QueryOptions): Promise<QueryHit[]> {
  if (!(await qmdOnPath())) {
    throw new Error('qmd not found on PATH');
  }
  return searchQmd(term, wikis, opts);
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
