import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parse as parseYaml, parseDocument } from 'yaml';
import { WikiSourceNotFoundError } from './errors';
import { defaultCommandRunner, type CommandRunner } from './forge';
import {
  defaultRemoteBranch,
  gitToplevel,
  remoteOriginUrl,
  repoId,
  repoRemoteName,
} from '@diffwiki/tsutils/server/gitx';
import { slugify } from '@diffwiki/tsutils/slug';
import { resolveTargetVersion } from './store';
import type {
  ContributionAccessResult,
  ContributionMode,
  ContributionsPolicy,
  HomeCard,
  LearningPolicy,
  ProjectConfig,
  ProjectContext,
  SiteConfig,
  SiteCopyright,
  SiteHome,
  WikiEntry,
} from './types';

// types -----------------------------------------------------------------------

export interface ReadProtectedConfigOptions {
  baseBranch?: string;
  runner?: CommandRunner;
}

export interface EvaluateContributionAccessOptions {
  canPush: boolean;
  actor?: string;
  actorTeams?: string[];
}

// api -------------------------------------------------------------------------

export const PROJECT_CONFIG_FILE = 'diffwiki.yaml';

/**
 * Read and normalise a repo/subdir `diffwiki.yaml` declaring one wiki root `path`
 * (default '.'), optional `title`, `site`, and `context`. Returns undefined when
 * absent (ENOENT); parse/read errors propagate.
 */
export async function readProjectConfig(dir: string): Promise<ProjectConfig | undefined> {
  let raw: string;
  try {
    raw = await fs.readFile(path.join(dir, PROJECT_CONFIG_FILE), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw err;
  }
  return parseProjectConfigYaml(raw);
}

/**
 * Read `diffwiki.yaml` strictly from protected `origin/<baseBranch>` when a
 * remote base ref exists in `repoRoot`, preventing unmerged branches from
 * loosening policy. Falls back to working-tree `diffwiki.yaml` for local-only
 * repositories without a remote base ref.
 */
export async function readProtectedProjectConfig(
  repoRoot: string,
  opts?: ReadProtectedConfigOptions,
): Promise<ProjectConfig | undefined> {
  const runner = opts?.runner ?? defaultCommandRunner;
  const baseBranch = opts?.baseBranch ?? (await detectProtectedBaseBranch(repoRoot, runner));
  if (baseBranch) {
    const ref = `refs/remotes/origin/${baseBranch}`;
    const hasRef = await runner('git', ['rev-parse', '--verify', '--quiet', ref], { cwd: repoRoot });
    if (hasRef.exitCode === 0) {
      const show = await runner('git', ['show', `${ref}:${PROJECT_CONFIG_FILE}`], { cwd: repoRoot });
      if (show.exitCode === 0) {
        return parseProjectConfigYaml(show.stdout);
      }
      // Protected base ref exists but has no diffwiki.yaml -> do not trust unmerged working tree policy.
      return undefined;
    }
  }
  return readProjectConfig(repoRoot);
}

/**
 * Evaluate whether an actor may write directly or via fork-PR under the
 * repository's protected `origin/main:diffwiki.yaml` contribution policy.
 */
export function evaluateContributionAccess(
  policy: ContributionsPolicy | undefined,
  opts: EvaluateContributionAccessOptions,
): ContributionAccessResult {
  const mode: ContributionMode = policy?.mode ?? 'contributors-only';
  if (mode === 'read-only') {
    return {
      allowed: false,
      mode,
      requiresFork: false,
      reason: 'wiki policy contributions.mode is read-only',
    };
  }

  const allowlist = policy?.contributors?.filter((entry) => entry.trim().length > 0) ?? [];
  const inAllowlist = allowlist.length === 0 || matchesContributorAllowlist(allowlist, opts.actor, opts.actorTeams);

  if (mode === 'contributors-only') {
    if (!opts.canPush) {
      return {
        allowed: false,
        mode,
        requiresFork: false,
        reason: 'push permission on the remote repository is required',
      };
    }
    if (!inAllowlist) {
      return {
        allowed: false,
        mode,
        requiresFork: false,
        reason: `actor "${opts.actor ?? 'unknown'}" is not listed in origin/main:diffwiki.yaml contributions.contributors`,
      };
    }
    return { allowed: true, mode, requiresFork: false };
  }

  // fork-pr mode
  if (opts.canPush) {
    if (!inAllowlist) {
      return {
        allowed: false,
        mode,
        requiresFork: false,
        reason: `actor "${opts.actor ?? 'unknown'}" is not listed in origin/main:diffwiki.yaml contributions.contributors`,
      };
    }
    return { allowed: true, mode, requiresFork: false };
  }
  return { allowed: true, mode, requiresFork: true };
}

/** The `context` block from `diffwiki.yaml`, or undefined when absent. */
export async function readContext(dir: string): Promise<ProjectContext | undefined> {
  return (await readProjectConfig(dir))?.context;
}

/** The `context.wikis` list from `diffwiki.yaml`, or `[]` when absent. */
export async function readContextWikis(dir: string): Promise<string[]> {
  return (await readProjectConfig(dir))?.context?.wikis ?? [];
}

/**
 * Write the recall/search `context.wikis` (and optional `context.paths`) into
 * `dir/diffwiki.yaml`, preserving every other key and comment via the YAML
 * Document API. Creates the file if absent.
 */
export async function setContextWikis(dir: string, wikis: string[], paths?: string[]): Promise<string> {
  const file = path.join(dir, PROJECT_CONFIG_FILE);
  let raw = '';
  try {
    raw = await fs.readFile(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  const doc = parseDocument(raw);
  doc.setIn(['context', 'wikis'], wikis);
  if (paths !== undefined) {
    if (paths.length > 0) doc.setIn(['context', 'paths'], paths);
    else doc.deleteIn(['context', 'paths']);
  }
  await fs.writeFile(file, doc.toString(), 'utf8');
  return file;
}

/**
 * Resolve `diffwiki.yaml` in `dir` into a single `WikiEntry` for `site preview`
 * and `site export --project`. Returns undefined when `diffwiki.yaml` is absent.
 */
export async function resolveProjectWiki(dir: string): Promise<WikiEntry | undefined> {
  const config = await readProjectConfig(dir);
  if (!config) return undefined;
  const absDir = path.resolve(dir);
  const contentPath = path.resolve(absDir, config.path);
  const repoRoot = (await gitToplevel(absDir)) ?? absDir;
  const subPath = path.relative(repoRoot, contentPath).split(path.sep).join('/') || '.';
  const rawName = (await repoRemoteName(repoRoot)) ?? path.basename(absDir);
  const slug = slugify(rawName) || 'wiki';
  const remoteUrl = await remoteOriginUrl(repoRoot);
  const baseId = (await repoId(repoRoot)) ?? `path:${repoRoot}`;
  return {
    id: `${baseId}#${subPath}`,
    slug,
    ...(config.title ? { title: config.title } : {}),
    source: {
      kind: remoteUrl ? 'remote' : 'local',
      ...(remoteUrl ? { remoteUrl } : {}),
    },
    path: contentPath,
    repoRoot,
    subPath,
    managed: false,
    writable: true,
    createdAt: new Date().toISOString(),
  };
}

/** The site block from `diffwiki.yaml`, or `{}` when absent. */
export async function readSiteConfig(dir: string): Promise<SiteConfig> {
  return (await readProjectConfig(dir))?.site ?? {};
}

/**
 * Create a throwaway DIFFWIKI_HOME seeded with a `wikis.json` (version 2) built
 * from the project's single-path `diffwiki.yaml` (or `docs/` fallback).
 * Callers own cleanup (`fs.rm(home, ...)`).
 */
export async function seedProjectHome(dir: string): Promise<{ home: string; wiki: WikiEntry }> {
  const absDir = path.resolve(dir);
  let wiki = await resolveProjectWiki(absDir);
  if (!wiki) {
    const docsDir = path.join(absDir, 'docs');
    const hasDocs = await isDirectory(docsDir);
    if (!hasDocs) {
      throw new WikiSourceNotFoundError(absDir);
    }
    const repoRoot = (await gitToplevel(absDir)) ?? absDir;
    const subPath = path.relative(repoRoot, docsDir).split(path.sep).join('/') || 'docs';
    const rawName = (await repoRemoteName(repoRoot)) ?? path.basename(absDir);
    const slug = slugify(rawName) || 'wiki';
    const remoteUrl = await remoteOriginUrl(repoRoot);
    const baseId = (await repoId(repoRoot)) ?? `path:${repoRoot}`;
    wiki = {
      id: `${baseId}#${subPath}`,
      slug,
      source: { kind: remoteUrl ? 'remote' : 'local', ...(remoteUrl ? { remoteUrl } : {}) },
      path: docsDir,
      repoRoot,
      subPath,
      managed: false,
      writable: true,
      createdAt: new Date().toISOString(),
    };
  }
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'diffwiki-project-'));
  await fs.writeFile(
    path.join(home, 'wikis.json'),
    `${JSON.stringify({ version: 2, wikis: [wiki] }, null, 2)}\n`,
    'utf8',
  );
  await fs.writeFile(
    path.join(home, 'config.json'),
    `${JSON.stringify({ defaultWiki: wiki.slug, version: resolveTargetVersion() }, null, 2)}\n`,
    'utf8',
  );
  return { home, wiki };
}

// helpers ---------------------------------------------------------------------

const CONTRIBUTION_MODES = new Set<ContributionMode>(['contributors-only', 'fork-pr', 'read-only']);

function parseProjectConfigYaml(raw: string): ProjectConfig {
  const parsed = (parseYaml(raw) ?? {}) as Record<string, unknown>;
  const title = typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : undefined;
  const wikiPath = typeof parsed.path === 'string' && parsed.path.trim() ? parsed.path.trim() : '.';
  const site = normaliseSite(parsed.site);
  const context = normaliseContext(parsed.context);
  const contributions = normaliseContributions(parsed.contributions);
  const learning = normaliseLearning(parsed.learning);
  return {
    ...(title ? { title } : {}),
    path: wikiPath,
    ...(site ? { site } : {}),
    ...(context ? { context } : {}),
    ...(contributions ? { contributions } : {}),
    ...(learning ? { learning } : {}),
  };
}

function normaliseContributions(raw: unknown): ContributionsPolicy | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const rawMode = typeof r.mode === 'string' ? r.mode.trim() : '';
  const mode: ContributionMode = CONTRIBUTION_MODES.has(rawMode as ContributionMode)
    ? (rawMode as ContributionMode)
    : 'contributors-only';
  const contributors = Array.isArray(r.contributors)
    ? r.contributors.filter((c): c is string => typeof c === 'string' && c.trim().length > 0).map((c) => c.trim())
    : undefined;
  if (!rawMode && (!contributors || contributors.length === 0)) return undefined;
  return {
    mode,
    ...(contributors && contributors.length > 0 ? { contributors } : {}),
  };
}

function normaliseLearning(raw: unknown): LearningPolicy | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const rawPrefix = typeof r.branchPrefix === 'string' && r.branchPrefix.trim() ? r.branchPrefix.trim() : 'learning/';
  const branchPrefix = rawPrefix.endsWith('/') ? rawPrefix : `${rawPrefix}/`;
  const topics: Record<string, string[]> = {};
  if (r.topics && typeof r.topics === 'object' && !Array.isArray(r.topics)) {
    for (const [key, value] of Object.entries(r.topics as Record<string, unknown>)) {
      const topic = key.trim();
      if (!topic || !Array.isArray(value)) continue;
      const globs = value.filter((g): g is string => typeof g === 'string' && g.trim().length > 0).map((g) => g.trim());
      if (globs.length > 0) topics[topic] = globs;
    }
  }
  return { branchPrefix, topics };
}

function normaliseHandle(value: string): string {
  return value.trim().replace(/^@+/, '').toLowerCase();
}

function matchesContributorAllowlist(allowlist: string[], actor?: string, actorTeams?: string[]): boolean {
  const candidates = new Set<string>();
  if (actor && actor.trim()) candidates.add(normaliseHandle(actor));
  for (const team of actorTeams ?? []) {
    if (team.trim()) candidates.add(normaliseHandle(team));
  }
  if (candidates.size === 0) return false;
  return allowlist.some((entry) => candidates.has(normaliseHandle(entry)));
}

async function detectProtectedBaseBranch(repoRoot: string, runner: CommandRunner): Promise<string | undefined> {
  const headRef = await runner('git', ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'], { cwd: repoRoot });
  if (headRef.exitCode === 0 && headRef.stdout.trim()) {
    const match = /^refs\/remotes\/origin\/(.+)$/.exec(headRef.stdout.trim());
    if (match?.[1]) return match[1];
  }
  for (const candidate of ['main', 'master']) {
    const res = await runner('git', ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${candidate}`], {
      cwd: repoRoot,
    });
    if (res.exitCode === 0) return candidate;
  }
  return defaultRemoteBranch(repoRoot);
}

function normaliseSite(raw: unknown): SiteConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const repo = typeof r.repo === 'string' ? r.repo : undefined;

  let copyright: SiteCopyright | undefined;
  if (typeof r.copyright === 'string') {
    copyright = { text: r.copyright };
  } else if (r.copyright && typeof r.copyright === 'object') {
    const c = r.copyright as Record<string, unknown>;
    if (typeof c.text === 'string') {
      copyright = { text: c.text, ...(typeof c.url === 'string' ? { url: c.url } : {}) };
    }
  }

  let home: SiteHome | undefined;
  if (r.home && typeof r.home === 'object') {
    const h = r.home as Record<string, unknown>;
    const tagline = typeof h.tagline === 'string' ? h.tagline : undefined;
    const cards: HomeCard[] = [];
    if (Array.isArray(h.cards)) {
      for (const c of h.cards) {
        if (!c || typeof c !== 'object') continue;
        const cc = c as Record<string, unknown>;
        if (typeof cc.title === 'string' && typeof cc.link === 'string') {
          cards.push({
            title: cc.title,
            link: cc.link,
            ...(typeof cc.icon === 'string' ? { icon: cc.icon } : {}),
            ...(typeof cc.subtitle === 'string' ? { subtitle: cc.subtitle } : {}),
          });
        }
      }
    }
    home = { ...(tagline !== undefined ? { tagline } : {}), ...(cards.length > 0 ? { cards } : {}) };
    if (Object.keys(home).length === 0) home = undefined;
  }

  if (repo === undefined && copyright === undefined && home === undefined) return undefined;
  return {
    ...(repo !== undefined ? { repo } : {}),
    ...(copyright !== undefined ? { copyright } : {}),
    ...(home !== undefined ? { home } : {}),
  };
}

function normaliseContext(raw: unknown): ProjectContext | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.wikis)) return undefined;
  const wikis = r.wikis.filter((w): w is string => typeof w === 'string' && w.trim().length > 0);
  if (wikis.length === 0) return undefined;
  const paths = Array.isArray(r.paths)
    ? r.paths.filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
    : undefined;
  return { wikis, ...(paths && paths.length > 0 ? { paths } : {}) };
}

async function isDirectory(target: string): Promise<boolean> {
  try {
    return (await fs.stat(target)).isDirectory();
  } catch {
    return false;
  }
}
