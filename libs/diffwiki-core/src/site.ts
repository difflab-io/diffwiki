import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileTimestamps, gitToplevel, remoteOriginUrl, repoId, repoRemoteName } from '@diffwiki/tsutils/server/gitx';
import { slugify } from '@diffwiki/tsutils/slug';
import { listArticleTree, readArticle, wikiMeta } from './browse';
import { readProjectConfig, readSiteConfig } from './config';
import { ArticleNotFoundError, WikiNotFoundError, WikiSourceNotFoundError } from './errors';
import { renderArticle } from './render';
import { resolveTargetVersion } from './store';
import type {
  ArticleNode,
  ListingEntry,
  LocalGraph,
  PageData,
  SiteConfig,
  TreeNode,
  WikiEntry,
  WikiInfo,
  WikiTree,
} from './types';
import { findWiki, listWikis, wikiGitStatus } from './wikis';

// types -----------------------------------------------------------------------

export interface WikiSelection {
  /** Include globs; when empty/undefined, every candidate wiki is included. */
  filter?: string[];
  /** Exclude globs, applied after the filter. */
  exclude?: string[];
}

export interface WikiSelectionResult {
  /** Wiki slugs to keep, in the input order. */
  included: string[];
  /** Human-readable problems (unmatched pattern, empty result). Empty => OK. */
  errors: string[];
}

// api -------------------------------------------------------------------------

/** Map core article nodes to UI nav nodes, assigning each its route path. */
export function toTreeNodes(wiki: string, nodes: ArticleNode[], showSystem = false): TreeNode[] {
  const visible = nodes.filter((n) => {
    if (!showSystem && n.audience === 'system') return false;
    if (isStatic() && (n.audience === 'private' || n.status === 'draft')) return false;
    return true;
  });
  return visible.map((n) =>
    n.children
      ? {
          name: n.name,
          title: n.title ?? n.name,
          path: n.slug ? `/${wiki}/${n.slug}` : undefined,
          ...(n.audience ? { audience: n.audience } : {}),
          ...(n.status ? { status: n.status } : {}),
          children: toTreeNodes(wiki, n.children, showSystem),
        }
      : {
          name: n.name,
          title: n.title ?? n.name,
          path: `/${wiki}/${n.slug}`,
          ...(n.audience ? { audience: n.audience } : {}),
          ...(n.status ? { status: n.status } : {}),
        },
  );
}

export async function buildWikis(opts?: { showSystem?: boolean }): Promise<WikiInfo[]> {
  const showSystem = opts?.showSystem ?? false;
  const entries = await listWikis();
  const infos = await Promise.all(entries.map((e) => toWikiInfo(e)));
  const visible = showSystem ? infos : infos.filter((w) => w.audience !== 'system');
  return isStatic() ? visible.filter((w) => w.audience !== 'private' && w.status !== 'draft') : visible;
}

export async function buildNavTree(opts?: { showSystem?: boolean }): Promise<WikiTree[]> {
  const showSystem = opts?.showSystem ?? false;
  const entries = await listWikis();
  const trees = await Promise.all(
    entries.map(async (e): Promise<WikiTree> => ({
      wiki: await toWikiInfo(e),
      nodes: toTreeNodes(e.slug, await listArticleTree(e.slug), showSystem),
    })),
  );
  const visible = showSystem ? trees : trees.filter((t) => t.wiki.audience !== 'system');
  return isStatic() ? visible.filter((t) => t.wiki.audience !== 'private' && t.wiki.status !== 'draft') : visible;
}

/**
 * Resolve a route to a rendered doc or a generated directory listing (or null).
 */
export async function resolvePage(
  wiki: string,
  slug: string,
  opts?: { localGraph?: LocalGraph },
): Promise<PageData | null> {
  try {
    const art = await readArticle(wiki, slug);
    const { html, toc } = await renderArticle(art.body, {
      wiki: art.wiki,
      slug: art.slug,
      isIndex: art.isIndex,
    });
    const { created, updated } = await fileTimestamps(art.path);
    const graph: LocalGraph = opts?.localGraph ?? { focus: `${art.wiki}/${art.slug}`, nodes: [], edges: [] };
    return {
      kind: 'doc',
      wiki: art.wiki,
      slug: art.slug,
      title: art.title,
      tags: art.tags,
      ...(art.audience === 'private' ? { audience: art.audience } : {}),
      ...(art.status === 'draft' ? { status: art.status } : {}),
      html,
      toc,
      path: `/${art.wiki}${art.slug ? `/${art.slug}` : ''}`,
      created,
      updated,
      graph,
    };
  } catch (err) {
    if (err instanceof WikiNotFoundError) return null;
    if (!(err instanceof ArticleNotFoundError)) throw err;
    let nodes: ArticleNode[];
    try {
      nodes = await listArticleTree(wiki);
    } catch (e) {
      if (e instanceof WikiNotFoundError) return null;
      throw e;
    }
    const folder = slug ? findNode(nodes, slug) : { title: undefined, children: nodes };
    if (!folder?.children) return null;
    const entries: ListingEntry[] = folder.children.map((n) => ({
      name: n.name,
      title: n.title ?? n.name,
      path: `/${wiki}/${n.slug ?? n.name}`,
      isDir: Array.isArray(n.children),
    }));
    const entry = !slug ? await findWiki(wiki).catch(() => undefined) : undefined;
    return {
      kind: 'listing',
      wiki,
      slug,
      title: folder.title ?? (slug ? (slug.split('/').pop() ?? slug) : (entry?.title ?? wiki)),
      entries,
    };
  }
}

export async function buildSiteConfig(): Promise<SiteConfig> {
  const dir = process.env.DIFFWIKI_PROJECT_DIR;
  if (!dir) return {};
  try {
    return await readSiteConfig(dir);
  } catch {
    return {};
  }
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

/**
 * Create a throwaway DIFFWIKI_HOME seeded with a `wikis.json` (version 2) built
 * from the repo's single-path `diffwiki.yaml` (or `docs/` fallback).
 * Callers own cleanup (`fs.rm(home, ...)`).
 */
export async function seedProjectHome(dir: string): Promise<{ home: string; wiki: WikiEntry }> {
  const absDir = path.resolve(dir);
  let wiki = await resolveProjectWiki(absDir);
  if (!wiki) {
    const docsDir = path.join(absDir, 'docs');
    if (!(await isDirectory(docsDir))) {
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

/**
 * Resolve which wiki slugs to keep for `diffwiki site export` given
 * `--filter` / `--exclude` glob patterns. Pure (no I/O).
 */
export function resolveWikiSelection(all: string[], sel: WikiSelection = {}): WikiSelectionResult {
  const filter = sel.filter ?? [];
  const exclude = sel.exclude ?? [];
  const errors: string[] = [];

  for (const p of filter) {
    if (!all.some((n) => globToRegExp(p).test(n))) errors.push(`--filter "${p}" matched no wikis`);
  }
  for (const p of exclude) {
    if (!all.some((n) => globToRegExp(p).test(n))) errors.push(`--exclude "${p}" matched no wikis`);
  }

  let included = filter.length > 0 ? all.filter((n) => matchesAny(n, filter)) : [...all];
  included = included.filter((n) => !matchesAny(n, exclude));

  const hasSelectionFlags = filter.length > 0 || exclude.length > 0;
  if (included.length === 0 && hasSelectionFlags && errors.length === 0) {
    errors.push('no wikis left to export after applying --filter/--exclude');
  }
  return { included, errors };
}

// helpers ---------------------------------------------------------------------

const isStatic = (): boolean => process.env.DIFFWIKI_STATIC === '1';

async function gitInfo(e: WikiEntry): Promise<{ branch?: string; behind?: number }> {
  if (isStatic()) return {};
  const s = await wikiGitStatus(e);
  return s ? { branch: s.branch, behind: s.hasUpstream ? s.behind : undefined } : {};
}

async function toWikiInfo(e: WikiEntry): Promise<WikiInfo> {
  const meta = await wikiMeta(e.path);
  const audience = meta.audience ?? e.audience;
  const title = e.title ?? meta.title;
  return {
    slug: e.slug,
    ...(title ? { title } : {}),
    path: e.path,
    repoRoot: e.repoRoot,
    subPath: e.subPath,
    source: e.source,
    managed: e.managed,
    writable: e.writable,
    ...(e.writableCheckedAt ? { writableCheckedAt: e.writableCheckedAt } : {}),
    ...(await gitInfo(e)),
    ...(audience ? { audience } : {}),
    ...(meta.status ? { status: meta.status } : {}),
  };
}

function findNode(nodes: ArticleNode[], slug: string): ArticleNode | undefined {
  for (const n of nodes) {
    if (n.slug === slug) return n;
    if (n.children) {
      const found = findNode(n.children, slug);
      if (found) return found;
    }
  }
  return undefined;
}

async function isDirectory(target: string): Promise<boolean> {
  try {
    return (await fs.stat(target)).isDirectory();
  } catch {
    return false;
  }
}

function globToRegExp(glob: string): RegExp {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`);
}

function matchesAny(name: string, patterns: string[]): boolean {
  return patterns.some((p) => globToRegExp(p).test(name));
}
