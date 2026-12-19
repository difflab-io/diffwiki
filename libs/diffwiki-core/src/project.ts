import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parse as parseYaml, parseDocument } from 'yaml';
import { WikiSourceNotFoundError } from './errors';
import { gitToplevel, remoteOriginUrl, repoId, repoRemoteName } from './git';
import { slugify } from './slugify';
import { CURRENT_SCHEMA_VERSION } from './types';
import type { HomeCard, ProjectConfig, ProjectContext, SiteConfig, SiteCopyright, SiteHome, WikiEntry } from './types';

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
  const parsed = (parseYaml(raw) ?? {}) as Record<string, unknown>;
  const title = typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : undefined;
  const wikiPath = typeof parsed.path === 'string' && parsed.path.trim() ? parsed.path.trim() : '.';
  const site = normaliseSite(parsed.site);
  const context = normaliseContext(parsed.context);
  return {
    ...(title ? { title } : {}),
    path: wikiPath,
    ...(site ? { site } : {}),
    ...(context ? { context } : {}),
  };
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
    `${JSON.stringify({ defaultWiki: wiki.slug }, null, 2)}\n`,
    'utf8',
  );
  await fs.writeFile(
    path.join(home, 'schema.json'),
    `${JSON.stringify({ schemaVersion: CURRENT_SCHEMA_VERSION, updatedAt: new Date().toISOString(), history: [] }, null, 2)}\n`,
    'utf8',
  );
  return { home, wiki };
}

// helpers ---------------------------------------------------------------------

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
