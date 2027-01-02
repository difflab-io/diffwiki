/**
 * Direct ripgrep (`@vscode/ripgrep`) + in-process `fzf` fuzzy search engine.
 *
 * Scans Markdown files for candidate lines matching any query token via the
 * bundled `@vscode/ripgrep` binary (no host `PATH` dependency), then
 * fuzzy-ranks candidates in-process via pure-TS `fzf` extended matching.
 *
 * @module
 */

import { spawn } from 'node:child_process';
import { createReadStream, existsSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { createLibLogger } from '@diffwiki/tsutils/logx';
import type { Diagnostic, QueryHit, QueryOptions, WikiEntry } from 'diffwiki-core';
import { extendedMatch, Fzf } from 'fzf';
import { defineSearchProvider } from './provider';
import type { WikiTarget } from './types';

// types -----------------------------------------------------------------------

export type SpawnRgFn = (args: string[]) => Promise<string>;
export type FuzzyRankFn = (candidates: string, query: string) => string | Promise<string>;
export type ReadFileFn = (absPath: string) => Promise<string[]>;

export interface ResolveRgDeps {
  loadBundledRg?: () => Promise<string | null>;
}

export interface RgLine {
  path: string;
  lineNumber: number;
  text: string;
}

export interface RipgrepDeps {
  spawnFn?: SpawnRgFn;
  rankFn?: FuzzyRankFn;
  readFn?: ReadFileFn;
  resolveRg?: ResolveRgDeps;
}

// api -------------------------------------------------------------------------

const log = createLibLogger('diffwiki', ['search', 'ripgrep']);

/**
 * Resolve the bundled `@vscode/ripgrep` executable path when present on disk.
 * Does not depend on a system `rg` binary on `PATH`.
 */
export async function resolveRgBinary(deps: ResolveRgDeps = {}): Promise<string | null> {
  return deps.loadBundledRg ? deps.loadBundledRg() : resolveBundledRgPath();
}

export const spawnRg: SpawnRgFn = createRgSpawner();

export const readFileLines: ReadFileFn = (absPath) =>
  new Promise<string[]>((resolve, reject) => {
    const lines: string[] = [];
    const stream = createReadStream(absPath, { encoding: 'utf8' });
    const rl = createInterface({ input: stream, crlfDelay: Infinity });
    rl.on('line', (line) => {
      lines.push(line);
      if (lines.length >= 20) {
        rl.close();
        stream.destroy();
      }
    });
    rl.on('close', () => resolve(lines));
    rl.on('error', reject);
    stream.on('error', reject);
  });

/** Return true when the bundled `@vscode/ripgrep` binary is available. */
export async function rgOnPath(spawnFn: SpawnRgFn = spawnRg, resolveDeps?: ResolveRgDeps): Promise<boolean> {
  if (spawnFn !== spawnRg) return probeCustomRg(spawnFn);
  return (await resolveRgBinary(resolveDeps)) !== null;
}

export function tokenizeRgQuery(query: string): string[] {
  return query.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];
}

export async function runRg(spawnFn: SpawnRgFn, query: string, roots: string[], limit = 20): Promise<string> {
  const tokens = tokenizeRgQuery(query);
  if (tokens.length === 0 || roots.length === 0) return '';
  const pattern = tokens.map(escapeRegex).join('|');
  const maxCount = limit > 0 ? limit : 20;
  const args = [
    '--line-number',
    '--no-heading',
    '--with-filename',
    '--color',
    'never',
    '--smart-case',
    '--max-count',
    String(maxCount),
    '--glob',
    '!**/.meta/**',
    '--glob',
    '!**/.*',
    '--iglob',
    'index.{md,mdx}',
    '--iglob',
    'readme.{md,mdx}',
    '-e',
    pattern,
    '--',
    ...roots,
  ];
  return spawnFn(args);
}

/** Fuzzy-rank newline-delimited ripgrep candidate lines in-process using `fzf`. */
export function fuzzyRank(candidates: string, query: string): string {
  const lines = candidates
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0);
  if (lines.length === 0 || query.trim().length === 0) return '';

  const fzf = new Fzf(lines, { match: extendedMatch });
  const results = fzf.find(query);
  if (results.length === 0) return '';
  return `${results.map((r) => r.item).join('\n')}\n`;
}

export function parseRgLine(line: string): RgLine | null {
  const m = /^(.*?):(\d+):(.*)$/.exec(line);
  if (!m) return null;
  return { path: m[1], lineNumber: Number(m[2]), text: m[3] };
}

export function matchWiki(filePath: string, wikis: WikiTarget[]): { wiki: string; relPath: string } | null {
  const sorted = [...wikis].sort((a, b) => b.path.length - a.path.length);
  for (const w of sorted) {
    const prefix = w.path.endsWith('/') ? w.path : `${w.path}/`;
    if (filePath.startsWith(prefix)) return { wiki: w.slug, relPath: filePath.slice(prefix.length) };
    if (filePath === w.path) return { wiki: w.slug, relPath: '' };
  }
  return null;
}

export async function cheapTitle(absPath: string, readFn: ReadFileFn = readFileLines): Promise<string> {
  let lines: string[];
  try {
    lines = await readFn(absPath);
  } catch {
    return fallbackTitle(absPath);
  }
  if (lines.length > 0 && lines[0].trim() === '---') {
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (line.trim() === '---' || line.trim() === '...') break;
      const m = line.match(/^title:\s*(.+)/i);
      if (m) return m[1].trim().replace(/^['"]|['"]$/g, '');
    }
  }
  for (const line of lines) {
    const m = line.match(/^#{1,6}\s+(.+)/);
    if (m) return m[1].trim();
  }
  return fallbackTitle(absPath);
}

/** Run bundled ripgrep candidate scan + in-process fzf fuzzy ranking across `wikis`. */
export async function searchRipgrep(
  term: string,
  wikis: WikiEntry[],
  opts: QueryOptions = {},
  deps: RipgrepDeps = {},
): Promise<QueryHit[]> {
  const spawnFn = deps.spawnFn ?? (deps.resolveRg ? createRgSpawner(deps.resolveRg) : spawnRg);
  const rankFn = deps.rankFn ?? fuzzyRank;
  const readFn = deps.readFn ?? readFileLines;
  const limit = opts.limit && opts.limit > 0 ? opts.limit : 20;
  const targets: WikiTarget[] = wikis.map((w) => ({ slug: w.slug, path: w.path }));
  const normPrefix = normalizePrefix(opts.prefix);
  const { roots, activeWikis } = resolveScope(targets, opts.wiki);

  if (roots.length === 0 || term.trim().length === 0) return [];
  const candidates = await runRg(spawnFn, term, roots, limit);
  if (candidates.trim().length === 0) return [];

  const { ranked, fuzzyRanked } = await rankCandidates(rankFn, candidates, term);
  const hits = await collectHits(ranked, activeWikis, normPrefix, limit, readFn);
  if (fuzzyRanked && hits.length > 0) assignScores(hits);
  return hits;
}

/** Report bundled `@vscode/ripgrep` binary and built-in fuzzy ranking readiness. */
export async function checkRipgrepHealth(deps: RipgrepDeps = {}): Promise<Diagnostic[]> {
  if (deps.spawnFn && deps.spawnFn !== spawnRg) {
    const ok = await probeCustomRg(deps.spawnFn);
    if (!ok) {
      return [{ level: 'warn', message: 'search engine "ripgrep": bundled @vscode/ripgrep binary unavailable' }];
    }
    return [
      { level: 'ok', message: 'search engine "ripgrep": rg ready (custom)' },
      { level: 'ok', message: 'search engine "ripgrep": built-in fzf fuzzy ranking enabled' },
    ];
  }

  const binary = await resolveRgBinary(deps.resolveRg);
  if (!binary) {
    return [{ level: 'warn', message: 'search engine "ripgrep": bundled @vscode/ripgrep binary unavailable' }];
  }

  return [
    { level: 'ok', message: 'search engine "ripgrep": rg ready (bundled @vscode/ripgrep)' },
    { level: 'ok', message: 'search engine "ripgrep": built-in fzf fuzzy ranking enabled' },
  ];
}

/** Bundled ripgrep + in-process fzf fuzzy search provider (server/CLI only). */
export const ripgrepSearchProvider = defineSearchProvider({
  name: 'ripgrep',
  types: ['fuzzy'],
  aliases: ['diffwiki-ripgrep'],
  isAvailable: () => rgOnPath(),
  search: (term, wikis, opts) => searchRipgrep(term, wikis, opts),
  checkHealth: () => checkRipgrepHealth(),
});

// helpers ---------------------------------------------------------------------

const INDEX_RE = /^(index|readme)\.mdx?$/i;

function isEligibleArticleRelPath(relPath: string): boolean {
  const norm = relPath.replace(/\\/g, '/');
  const segs = norm.split('/').filter(Boolean);
  if (segs.length === 0) return false;
  if (segs.some((seg) => seg.startsWith('.'))) return false;
  return INDEX_RE.test(segs[segs.length - 1]);
}

function fallbackTitle(absPath: string): string {
  const base = path.basename(absPath);
  if (INDEX_RE.test(base)) {
    const parent = path.basename(path.dirname(absPath));
    if (parent && parent !== '.' && parent !== path.sep) return parent;
  }
  return path.basename(absPath, path.extname(absPath));
}

function createRgSpawner(resolveDeps?: ResolveRgDeps): SpawnRgFn {
  return async (args) => {
    const binary = await resolveRgBinary(resolveDeps);
    if (!binary) {
      throw new Error('bundled @vscode/ripgrep binary is unavailable on this platform');
    }
    log.debug('resolved bundled ripgrep binary', { binary });
    return spawnBinary(binary, args);
  };
}

async function resolveBundledRgPath(): Promise<string | null> {
  try {
    const pkg = ['@vscode', 'ripgrep'].join('/');
    const mod = (await import(/* @vite-ignore */ pkg)) as { rgPath?: unknown };
    const rgPath = mod.rgPath;
    return typeof rgPath === 'string' && rgPath.length > 0 && existsSync(rgPath) ? rgPath : null;
  } catch {
    return null;
  }
}

function spawnBinary(binary: string, args: string[]): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const proc = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    proc.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0 || code === 1) resolve(Buffer.concat(chunks).toString('utf8'));
      else reject(new Error(`rg exited with code ${code}`));
    });
  });
}

async function probeCustomRg(spawnFn: SpawnRgFn): Promise<boolean> {
  try {
    await spawnFn(['--version']);
    return true;
  } catch {
    return false;
  }
}

function escapeRegex(token: string): string {
  return token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizePrefix(prefix?: string): string | null {
  if (!prefix || prefix.trim().length === 0) return null;
  return prefix
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
}

function resolveScope(
  wikis: WikiTarget[],
  wikiFilter?: string | string[],
): { roots: string[]; activeWikis: WikiTarget[] } {
  if (!wikiFilter) return { roots: wikis.map((w) => w.path), activeWikis: wikis };
  const wanted = new Set((Array.isArray(wikiFilter) ? wikiFilter : [wikiFilter]).map((s) => s.trim()).filter(Boolean));
  if (wanted.size === 0) return { roots: wikis.map((w) => w.path), activeWikis: wikis };
  const active = wikis.filter((w) => wanted.has(w.slug));
  return { roots: active.map((w) => w.path), activeWikis: active };
}

async function rankCandidates(
  rankFn: FuzzyRankFn,
  candidates: string,
  term: string,
): Promise<{ ranked: string; fuzzyRanked: boolean }> {
  try {
    const out = await rankFn(candidates, term);
    if (out.trim().length > 0) return { ranked: out, fuzzyRanked: true };
  } catch {
    /* fuzzy ranker failed; fall back to ripgrep order */
  }
  return { ranked: candidates, fuzzyRanked: false };
}

async function collectHits(
  ranked: string,
  activeWikis: WikiTarget[],
  pathPrefix: string | null,
  limit: number,
  readFn: ReadFileFn,
): Promise<QueryHit[]> {
  const seen = new Set<string>();
  const hits: QueryHit[] = [];
  for (const line of ranked.split('\n')) {
    if (hits.length >= limit) break;
    const parsed = parseRgLine(line);
    if (!parsed || seen.has(parsed.path)) continue;
    seen.add(parsed.path);

    const matched = matchWiki(parsed.path, activeWikis);
    if (!matched) continue;
    if (!isEligibleArticleRelPath(matched.relPath)) continue;
    if (pathPrefix && matched.relPath !== pathPrefix && !matched.relPath.startsWith(`${pathPrefix}/`)) continue;

    const title = await cheapTitle(parsed.path, readFn);
    const snippet = parsed.text.trim();
    hits.push({
      wiki: matched.wiki,
      path: parsed.path,
      title,
      tags: [],
      snippet: snippet.length > 0 ? snippet : undefined,
    });
  }
  return hits;
}

function assignScores(hits: QueryHit[]): void {
  const total = hits.length;
  hits.forEach((hit, i) => {
    hit.score = Number(((total - i) / total).toFixed(3));
  });
}
