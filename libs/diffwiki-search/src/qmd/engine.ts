/**
 * Direct qmd search engine (keyword, semantic, and hybrid modes with warm MCP
 * daemon optimization and frontmatter-stripped mirrors).
 *
 * @module
 */

import { existsSync, readdirSync } from 'node:fs';
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createLibLogger } from '@diffwiki/tsutils/logx';
import { resolveHome, type Diagnostic, type QueryHit, type QueryOptions, type WikiEntry } from 'diffwiki-core';
import { defineSearchProvider } from '../provider';
import {
  collectionAdd,
  collectionRemove,
  contextAdd,
  embed as qmdEmbed,
  searchJson,
  searchStructuredJson,
  statusRaw as qmdStatusRaw,
  update as qmdUpdate,
} from './commands';
import { ensureDaemon, mcpBaseUrl, probeHealth } from './daemon';
import { mcpSearch } from './mcp';
import { modelsDir, qmdEnv, qmdIndexPath, qmdOnPath, resolveQmd } from './qmd';
import { enrichHits, rowsToHits } from './snippet';
import {
  contextText,
  mirrorDir,
  qmdUri,
  rebuildStrippedMirror,
  registeredMarker,
  syncStrippedContent,
  type ArticleMeta,
} from './stripped';
import type { FetchFn, QmdHit, QmdStatusInfo, SearchExpansion, SpawnFn, StatMtimeFn, WikiTarget } from './types';

// types -----------------------------------------------------------------------

export interface QmdEngineDeps {
  home?: string;
  statMtime?: StatMtimeFn;
  fetchFn?: FetchFn;
  spawnFn?: SpawnFn;
}

// api -------------------------------------------------------------------------

const log = createLibLogger('diffwiki', ['search', 'qmd']);

export const realStatMtime: StatMtimeFn = async (filePath) => {
  try {
    return (await stat(filePath)).mtimeMs;
  } catch {
    return 0;
  }
};

const INDEX_RE = /^(index|readme)\.mdx?$/i;

export async function newestMdMtime(dirs: string[], statFn: StatMtimeFn = realStatMtime): Promise<number> {
  let newest = 0;
  const walk = async (dir: string): Promise<void> => {
    let entries: Array<{ name: string; isDirectory: () => boolean; isFile: () => boolean }>;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && INDEX_RE.test(entry.name)) {
        const mt = await statFn(full);
        if (mt > newest) newest = mt;
      }
    }
  };
  for (const d of dirs) await walk(d);
  return newest;
}

export async function qmdIndexMtime(home: string, statMtime: StatMtimeFn = realStatMtime): Promise<number> {
  const base = qmdIndexPath(home);
  const mtimes = await Promise.all([statMtime(base), statMtime(`${base}-wal`), statMtime(`${base}-shm`)]);
  return Math.max(...mtimes);
}

export function parseQmdStatus(text: string): QmdStatusInfo {
  const total = /Total:\s*(\d+)/i.exec(text);
  const pending = /Pending:\s*(\d+)/i.exec(text);
  return {
    docsIndexed: total ? Number(total[1]) : 0,
    embeddingsPending: pending ? Number(pending[1]) : 0,
  };
}

export function warmEnabled(env: NodeJS.ProcessEnv): boolean {
  return env.DIFFWIKI_QMD_WARM !== '0';
}

/** Run qmd keyword, semantic, or hybrid search across `wikis`. */
export async function searchQmd(
  term: string,
  wikis: WikiEntry[],
  opts: QueryOptions = {},
  deps: QmdEngineDeps = {},
): Promise<QueryHit[]> {
  const home = deps.home ?? resolveHome();
  const statMtime = deps.statMtime ?? realStatMtime;
  const fetchFn = deps.fetchFn ?? (globalThis.fetch as unknown as FetchFn);
  const env = qmdEnv(home);
  const type = opts.type ?? 'keyword';
  const limit = opts.limit && opts.limit > 0 ? opts.limit : 20;
  const collection = typeof opts.wiki === 'string' && opts.wiki.length > 0 ? opts.wiki : undefined;
  const targets: WikiTarget[] = wikis.map((w) => ({ slug: w.slug, path: w.path }));
  const expansions =
    Array.isArray(opts.expansions) && opts.expansions.length > 0 ? (opts.expansions as SearchExpansion[]) : undefined;

  await ensureFresh(home, targets, type, statMtime, fetchFn);

  let hits: QmdHit[] | null = null;
  if (warmEnabled(env)) {
    hits = await warmSearch(env, term, type, limit, collection, fetchFn, deps.spawnFn, expansions);
  }
  if (hits === null) {
    hits = await coldSearch(env, term, type, limit, collection, expansions);
  }

  await enrichHits(hits, targets);
  return toQueryHits(hits, targets);
}

/** Rebuild qmd stripped mirrors, reindex all wikis, and optionally embed. */
export async function indexQmd(
  wikis: WikiEntry[],
  opts: { embed?: boolean } = {},
  deps: QmdEngineDeps = {},
): Promise<{ indexed: number }> {
  const home = deps.home ?? resolveHome();
  const env = qmdEnv(home);
  const targets: WikiTarget[] = wikis.map((w) => ({ slug: w.slug, path: w.path }));

  await fullStrippedReindex(env, home, targets);
  if (opts.embed) {
    log.info('embedding qmd index');
    await qmdEmbed({ env });
  }
  return { indexed: targets.length };
}

/** Report qmd availability, index readiness, and warm daemon status. */
export async function checkQmdHealth(deps: QmdEngineDeps = {}): Promise<Diagnostic[]> {
  const home = deps.home ?? resolveHome();
  const fetchFn = deps.fetchFn ?? (globalThis.fetch as unknown as FetchFn);
  const env = qmdEnv(home);

  if (!(await qmdOnPath())) {
    return [{ level: 'warn', message: 'search engine "qmd": qmd not found on PATH (optional)' }];
  }

  const diagnostics: Diagnostic[] = [];
  let docsIndexed = 0;
  let embeddingsPending = 0;
  try {
    ({ docsIndexed, embeddingsPending } = parseQmdStatus(await qmdStatusRaw({ env })));
  } catch (err) {
    diagnostics.push({ level: 'warn', message: `search engine "qmd": status unavailable (${String(err)})` });
  }

  diagnostics.push({
    level: 'ok',
    message: `search engine "qmd": ready (${docsIndexed} docs indexed, ${embeddingsPending} pending embeddings)`,
  });

  if (!hasModels(home)) {
    diagnostics.push({
      level: 'warn',
      message:
        'search engine "qmd": semantic/hybrid will download models (~2GB) on first use (run: diffwiki search index --embed)',
    });
  }

  if (warmEnabled(env)) {
    const up = await probeHealth(mcpBaseUrl(env), fetchFn, 1000);
    diagnostics.push({
      level: 'ok',
      message: up
        ? `search engine "qmd": warm daemon running at ${mcpBaseUrl(env)}`
        : `search engine "qmd": warm daemon idle (starts on first search at ${mcpBaseUrl(env)})`,
    });
  }

  return diagnostics;
}

/** Direct qmd search provider supporting keyword, semantic, and hybrid modes. */
export const qmdSearchProvider = defineSearchProvider({
  name: 'qmd',
  types: ['keyword', 'semantic', 'hybrid'],
  aliases: ['diffwiki-qmd'],
  isAvailable: () => qmdOnPath(),
  search: (term, wikis, opts) => searchQmd(term, wikis, opts),
  index: (wikis, opts) => indexQmd(wikis, opts),
  checkHealth: () => checkQmdHealth(),
});

// helpers ---------------------------------------------------------------------

function hasModels(home: string): boolean {
  try {
    const dir = modelsDir(home);
    return existsSync(dir) && readdirSync(dir).length > 0;
  } catch {
    return false;
  }
}

function isAlreadyExists(err: unknown): boolean {
  return /already exists/i.test(err instanceof Error ? err.message : String(err));
}

async function ensureMirrorRegistered(env: NodeJS.ProcessEnv, home: string, wikis: WikiTarget[]): Promise<void> {
  for (const w of wikis) {
    const mirror = mirrorDir(home, w.slug);
    const marker = registeredMarker(home, w.slug);
    const migrated = existsSync(marker);
    if (!migrated) {
      try {
        await collectionRemove(w.slug, { env });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!/not found|does not exist|no such/i.test(msg)) throw err;
      }
    }
    try {
      await collectionAdd(mirror, w.slug, { env });
    } catch (err) {
      if (!isAlreadyExists(err)) throw err;
    }
    if (!migrated) {
      await mkdir(dirname(marker), { recursive: true });
      await writeFile(marker, 'registered\n', 'utf8');
      log.info(`re-pointed wiki ${w.slug} at stripped mirror`, { mirror });
    }
  }
}

async function addContextEntries(
  env: NodeJS.ProcessEnv,
  name: string,
  entries: Array<{ relPath: string; meta: ArticleMeta }>,
): Promise<void> {
  for (const { relPath, meta } of entries) {
    const text = contextText(meta);
    if (!text) continue;
    try {
      await contextAdd(qmdUri(name, relPath), text, { env });
    } catch (err) {
      log.warn(`context add failed for ${name}/${relPath}`, { error: String(err) });
    }
  }
}

async function fullStrippedReindex(env: NodeJS.ProcessEnv, home: string, wikis: WikiTarget[]): Promise<void> {
  const metaByWiki = new Map<string, Array<{ relPath: string; meta: ArticleMeta }>>();
  for (const w of wikis) {
    metaByWiki.set(w.slug, await rebuildStrippedMirror(w.path, mirrorDir(home, w.slug)));
  }
  await ensureMirrorRegistered(env, home, wikis);
  await qmdUpdate({ env });
  for (const w of wikis) {
    await addContextEntries(env, w.slug, metaByWiki.get(w.slug) ?? []);
  }
}

async function ensureFresh(
  home: string,
  wikis: WikiTarget[],
  searchType: string,
  statMtime: StatMtimeFn,
  fetchFn: FetchFn,
): Promise<void> {
  try {
    const contentMtime = await newestMdMtime(
      wikis.map((w) => w.path),
      statMtime,
    );
    if (contentMtime === 0) return;
    if ((await qmdIndexMtime(home, statMtime)) >= contentMtime) return;

    const env = qmdEnv(home);
    if (await probeHealth(mcpBaseUrl(env), fetchFn, 1000)) {
      log.warn('qmd daemon is serving the index; skipping on-search update');
      return;
    }

    log.info('qmd index stale; syncing stripped mirror and running qmd update');
    for (const w of wikis) {
      await syncStrippedContent(w.path, mirrorDir(home, w.slug), statMtime);
    }
    await qmdUpdate({ env });

    if (searchType === 'semantic' || searchType === 'hybrid') {
      try {
        const { embeddingsPending } = parseQmdStatus(await qmdStatusRaw({ env }));
        if (embeddingsPending > 0) await qmdEmbed({ env });
      } catch {
        /* best-effort */
      }
    }
  } catch {
    /* best-effort freshness check */
  }
}

async function coldSearch(
  env: NodeJS.ProcessEnv,
  term: string,
  type: string,
  limit: number,
  collection: string | undefined,
  expansions: SearchExpansion[] | undefined,
): Promise<QmdHit[]> {
  const rows =
    expansions && expansions.length > 0
      ? await searchStructuredJson(expansions, { limit, collection, intent: term }, { env })
      : await searchJson(type, { term, limit, collection }, { env });
  return rowsToHits(Array.isArray(rows) ? rows : []);
}

async function warmSearch(
  env: NodeJS.ProcessEnv,
  term: string,
  type: string,
  limit: number,
  collection: string | undefined,
  fetchFn: FetchFn,
  spawnFn: SpawnFn | undefined,
  expansions: SearchExpansion[] | undefined,
): Promise<QmdHit[] | null> {
  try {
    const qmdCommand = (await resolveQmd()) ?? undefined;
    const baseUrl = await ensureDaemon(env, { fetchFn, spawnFn, qmdCommand });
    if (!baseUrl) return null;
    const rows = await mcpSearch(baseUrl, { term, type, collection, limit, minScore: 0, expansions }, fetchFn);
    return rowsToHits(rows);
  } catch (err) {
    log.warn('qmd warm search failed; falling back to cold CLI', { error: String(err) });
    return null;
  }
}

function toQueryHits(hits: QmdHit[], wikis: WikiTarget[]): QueryHit[] {
  const bySlug = new Map(wikis.map((w) => [w.slug, w.path]));
  return hits.map((h) => ({
    wiki: h.wiki,
    path: bySlug.has(h.wiki) ? join(bySlug.get(h.wiki)!, h.relPath) : h.relPath,
    title: h.title,
    tags: [],
    ...(h.snippet ? { snippet: h.snippet } : {}),
    ...(h.rawChunk ? { rawChunk: h.rawChunk } : {}),
    ...(h.cleanedChunk ? { cleanedChunk: h.cleanedChunk } : {}),
    ...(h.line !== undefined ? { line: h.line } : {}),
    ...(h.snippetFromBody ? { snippetFromBody: h.snippetFromBody } : {}),
    ...(h.score !== undefined ? { score: h.score } : {}),
    ...(h.docid ? { docid: h.docid } : {}),
  }));
}
