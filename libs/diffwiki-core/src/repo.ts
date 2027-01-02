import fs from 'node:fs/promises';
import path from 'node:path';
import { InvalidTargetError, WikiSourceNotFoundError } from './errors';
import { gitToplevel, repoId, upstreamStatus } from '@diffwiki/tsutils/server/gitx';
import { readProjectConfig } from './project';
import { readRegistry } from './store';
import type { ProjectConfig, WikiEntry } from './types';

// types -----------------------------------------------------------------------

export interface DiscoveredWikiSource {
  repoRoot: string;
  contentPath: string;
  subPath: string;
  title?: string;
  config?: ProjectConfig;
  detectedVia: 'diffwiki.yaml' | 'docs' | 'subpath';
}

export interface WikiGitStatus {
  branch?: string;
  ahead: number;
  behind: number;
  hasUpstream: boolean;
}

// api -------------------------------------------------------------------------

/** Normalize a relative subpath inside a repo ('.' for root, forward slashes, no traversal). */
export function normalizeSubPath(raw?: string): string {
  if (!raw) return '.';
  const cleaned = raw.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!cleaned || cleaned === '.') return '.';
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.some((p) => p === '.' || p === '..')) {
    throw new InvalidTargetError(raw, 'subpath cannot contain traversal segments');
  }
  return parts.join('/');
}

/**
 * Compute the stable registry dedupe id for a wiki: `<repoId>#<subPath>`.
 * Keeps distinct subdirectories of one monorepo separate while deduplicating
 * repeated registrations of the exact same repo + subpath.
 */
export async function computeWikiId(repoRoot: string, subPath: string): Promise<string> {
  const absRoot = path.resolve(repoRoot);
  const normSub = normalizeSubPath(subPath);
  const base = (await repoId(absRoot)) ?? `path:${absRoot}`;
  return `${base}#${normSub}`;
}

/**
 * Discover a wiki inside `repoRoot` (optionally scoped to `requestedSubPath`):
 * 1. If `requestedSubPath` is provided, inspect `<repoRoot>/<subPath>/diffwiki.yaml`
 *    else use `<repoRoot>/<subPath>` if it is an existing directory.
 * 2. Otherwise inspect `<repoRoot>/diffwiki.yaml` (resolving its single `path`),
 *    else fall back to `<repoRoot>/docs/` if it is an existing directory.
 * 3. Otherwise throw `WikiSourceNotFoundError`.
 */
export async function discoverWikiInRepo(
  repoRoot: string,
  requestedSubPath?: string,
  sourceLabel?: string,
): Promise<DiscoveredWikiSource> {
  const absRoot = path.resolve(repoRoot);
  const label = sourceLabel ?? absRoot;

  if (requestedSubPath && normalizeSubPath(requestedSubPath) !== '.') {
    const norm = normalizeSubPath(requestedSubPath);
    const subDir = path.resolve(absRoot, norm);
    assertWithin(absRoot, subDir, norm);
    if (!(await isDirectory(subDir))) {
      throw new WikiSourceNotFoundError(`${label}/${norm}`);
    }
    const subConfig = await readProjectConfig(subDir);
    if (subConfig) {
      const resolved = path.resolve(subDir, subConfig.path);
      assertWithin(absRoot, resolved, subConfig.path);
      if (!(await isDirectory(resolved))) {
        throw new WikiSourceNotFoundError(`${label}/${norm}`);
      }
      const rel = path.relative(absRoot, resolved).split(path.sep).join('/') || '.';
      return {
        repoRoot: absRoot,
        contentPath: resolved,
        subPath: rel,
        title: subConfig.title,
        config: subConfig,
        detectedVia: 'diffwiki.yaml',
      };
    }
    return {
      repoRoot: absRoot,
      contentPath: subDir,
      subPath: norm,
      detectedVia: 'subpath',
    };
  }

  const rootConfig = await readProjectConfig(absRoot);
  if (rootConfig) {
    const resolved = path.resolve(absRoot, rootConfig.path);
    assertWithin(absRoot, resolved, rootConfig.path);
    if (!(await isDirectory(resolved))) {
      throw new WikiSourceNotFoundError(label);
    }
    const rel = path.relative(absRoot, resolved).split(path.sep).join('/') || '.';
    return {
      repoRoot: absRoot,
      contentPath: resolved,
      subPath: rel,
      title: rootConfig.title,
      config: rootConfig,
      detectedVia: 'diffwiki.yaml',
    };
  }

  const docsDir = path.join(absRoot, 'docs');
  if (await isDirectory(docsDir)) {
    return {
      repoRoot: absRoot,
      contentPath: docsDir,
      subPath: 'docs',
      detectedVia: 'docs',
    };
  }

  throw new WikiSourceNotFoundError(label);
}

/**
 * Resolve the registered wiki that contains `cwd`: prefers the most specific
 * matching content path, then falls back to a wiki sharing the same repo root.
 */
export async function resolveCwdWiki(cwd: string): Promise<WikiEntry | undefined> {
  const abs = path.resolve(cwd);
  const all = (await readRegistry()).wikis;
  const within = (base: string) => abs === base || abs.startsWith(base + path.sep);

  let best: WikiEntry | undefined;
  let bestLen = -1;
  for (const w of all) {
    if (within(path.resolve(w.path)) && path.resolve(w.path).length > bestLen) {
      best = w;
      bestLen = path.resolve(w.path).length;
    }
  }
  if (best) return best;

  const top = await gitToplevel(abs);
  if (top) {
    const absTop = path.resolve(top);
    const sameRoot = all.filter((w) => path.resolve(w.repoRoot) === absTop);
    if (sameRoot.length === 1) return sameRoot[0];
    const id = await repoId(absTop);
    if (id) {
      const sameId = all.filter((w) => w.id.startsWith(`${id}#`));
      if (sameId.length === 1) return sameId[0];
    }
  }

  for (const w of all) {
    if (within(path.resolve(w.repoRoot)) && path.resolve(w.repoRoot).length > bestLen) {
      best = w;
      bestLen = path.resolve(w.repoRoot).length;
    }
  }
  return best;
}

/** Branch + upstream status for a wiki from its repository root. */
export async function wikiGitStatus(entry: WikiEntry): Promise<WikiGitStatus | undefined> {
  if (!entry.repoRoot) return undefined;
  const top = await gitToplevel(entry.repoRoot);
  if (!top) return undefined;
  const s = await upstreamStatus(entry.repoRoot);
  return { branch: s.branch, ahead: s.ahead, behind: s.behind, hasUpstream: s.hasUpstream };
}

// helpers ---------------------------------------------------------------------

async function isDirectory(target: string): Promise<boolean> {
  try {
    return (await fs.stat(target)).isDirectory();
  } catch {
    return false;
  }
}

function assertWithin(root: string, candidate: string, raw: string): void {
  if (candidate !== root && !candidate.startsWith(root + path.sep)) {
    throw new InvalidTargetError(raw, 'wiki path escapes repository root');
  }
}
