/**
 * Direct ripgrep (`rg`) + `fzf` fuzzy search engine.
 *
 * Scans Markdown files for candidate lines matching any query token via `rg`,
 * then fuzzy-ranks candidates via `fzf --filter` (falling back to plain `rg`
 * order when `fzf` is absent).
 *
 * @module
 */

import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { hasCommand } from '@diffwiki/tsutils/server/processx';
import type { Diagnostic, QueryHit, QueryOptions, WikiEntry } from 'diffwiki-core';
import { defineSearchProvider } from './provider';
import type { WikiTarget } from './types';

// types -----------------------------------------------------------------------

export type SpawnRgFn = (args: string[]) => Promise<string>;
export type SpawnFzfFn = (args: string[], input: string) => Promise<string>;
export type ReadFileFn = (absPath: string) => Promise<string[]>;

export interface RgLine {
  path: string;
  lineNumber: number;
  text: string;
}

export interface RipgrepDeps {
  spawnFn?: SpawnRgFn;
  fzfFn?: SpawnFzfFn;
  readFn?: ReadFileFn;
}

// api -------------------------------------------------------------------------

export const spawnRg: SpawnRgFn = (args) =>
  new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const proc = spawn('rg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    proc.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0 || code === 1) resolve(Buffer.concat(chunks).toString('utf8'));
      else reject(new Error(`rg exited with code ${code}`));
    });
  });

export const spawnFzf: SpawnFzfFn = (args, input) =>
  new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const proc = spawn('fzf', args, { stdio: ['pipe', 'pipe', 'ignore'] });
    proc.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0 || code === 1) resolve(Buffer.concat(chunks).toString('utf8'));
      else reject(new Error(`fzf exited with code ${code}`));
    });
    proc.stdin.on('error', () => {
      /* ignore EPIPE if fzf closes stdin early */
    });
    proc.stdin.end(input);
  });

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

export async function rgOnPath(spawnFn: SpawnRgFn = spawnRg): Promise<boolean> {
  return toolOnPath('rg', spawnFn === spawnRg ? null : () => spawnFn(['--version']));
}

export async function fzfOnPath(fzfFn: SpawnFzfFn = spawnFzf): Promise<boolean> {
  return toolOnPath('fzf', fzfFn === spawnFzf ? null : () => fzfFn(['--version'], ''));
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
    '*.{md,mdx}',
    '-e',
    pattern,
    '--',
    ...roots,
  ];
  return spawnFn(args);
}

export async function fuzzyRank(fzfFn: SpawnFzfFn, candidates: string, query: string): Promise<string> {
  if (candidates.trim().length === 0) return '';
  return fzfFn(['--filter', query], candidates);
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
    return path.basename(absPath, path.extname(absPath));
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
  return path.basename(absPath, path.extname(absPath));
}

/** Run ripgrep + optional fzf fuzzy search across `wikis`. */
export async function searchRipgrep(
  term: string,
  wikis: WikiEntry[],
  opts: QueryOptions = {},
  deps: RipgrepDeps = {},
): Promise<QueryHit[]> {
  const spawnFn = deps.spawnFn ?? spawnRg;
  const fzfFn = deps.fzfFn ?? spawnFzf;
  const readFn = deps.readFn ?? readFileLines;
  const limit = opts.limit && opts.limit > 0 ? opts.limit : 20;
  const targets: WikiTarget[] = wikis.map((w) => ({ slug: w.slug, path: w.path }));
  const normPrefix = normalizePrefix(opts.prefix);
  const { roots, activeWikis } = resolveScope(targets, opts.wiki);

  if (roots.length === 0 || term.trim().length === 0) return [];
  const candidates = await runRg(spawnFn, term, roots, limit);
  if (candidates.trim().length === 0) return [];

  const { ranked, fuzzyRanked } = await rankCandidates(fzfFn, candidates, term);
  const hits = await collectHits(ranked, activeWikis, normPrefix, limit, readFn);
  if (fuzzyRanked && hits.length > 0) assignScores(hits);
  return hits;
}

/** Report ripgrep and fzf availability diagnostics. */
export async function checkRipgrepHealth(deps: RipgrepDeps = {}): Promise<Diagnostic[]> {
  const rgPresent = await rgOnPath(deps.spawnFn ?? spawnRg);
  if (!rgPresent) {
    return [{ level: 'warn', message: 'search engine "ripgrep": rg not found on PATH (optional)' }];
  }
  const fzfPresent = await fzfOnPath(deps.fzfFn ?? spawnFzf);
  return [
    { level: 'ok', message: 'search engine "ripgrep": rg ready' },
    fzfPresent
      ? { level: 'ok', message: 'search engine "ripgrep": fzf ready (fuzzy ranking enabled)' }
      : { level: 'warn', message: 'search engine "ripgrep": fzf not found (using plain ripgrep order)' },
  ];
}

/** Direct ripgrep + optional fzf fuzzy search provider. */
export const ripgrepSearchProvider = defineSearchProvider({
  name: 'ripgrep',
  types: ['fuzzy'],
  aliases: ['diffwiki-ripgrep'],
  isAvailable: () => rgOnPath(),
  search: (term, wikis, opts) => searchRipgrep(term, wikis, opts),
  checkHealth: () => checkRipgrepHealth(),
});

// helpers ---------------------------------------------------------------------

async function toolOnPath(name: string, probe: (() => Promise<unknown>) | null): Promise<boolean> {
  if (probe) {
    try {
      await probe();
      return true;
    } catch {
      return false;
    }
  }
  return hasCommand(name);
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
  fzfFn: SpawnFzfFn,
  candidates: string,
  term: string,
): Promise<{ ranked: string; fuzzyRanked: boolean }> {
  try {
    const out = await fuzzyRank(fzfFn, candidates, term);
    if (out.trim().length > 0) return { ranked: out, fuzzyRanked: true };
  } catch {
    /* fzf unavailable; fall back to ripgrep order */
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
