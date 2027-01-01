/**
 * Storage layout paths and schema validators for `~/.diffwiki` (`wikis.json`,
 * managed clones, managed worktrees, articles, and colocated `.meta/`).
 *
 * @module
 */

import {
  configPath,
  logsDir,
  resolveHome,
  templatesDir,
  wikiDir,
  wikiMetaDir,
  wikiRepoDir,
  wikiWorktreeDir,
  wikiWorktreesDir,
  wikisDir,
  wikisRegistryPath,
} from '../paths';
import type { Article, WikiEntry, WikiRegistry } from '../types';

// types -----------------------------------------------------------------------

export type { Article, WikiEntry, WikiRegistry };

export type MetaStorageTier = 'tracked' | 'local';

export interface DiffwikiHomePaths {
  readonly home: string;
  readonly configFile: string;
  readonly registryFile: string;
  readonly wikisDir: string;
  readonly templatesDir: string;
  readonly logsDir: string;
  wikiDir(slug: string): string;
  wikiRepoDir(slug: string): string;
  wikiWorktreesDir(slug: string): string;
  wikiWorktreeDir(slug: string, branchSlug: string): string;
  wikiMetaDir(slug: string): string;
}

// api -------------------------------------------------------------------------

export const WIKI_REGISTRY_VERSION = 2 as const;

/** Resolve all well-known directory and file paths for a Diffwiki home directory. */
export function resolveHomePaths(home = resolveHome()): DiffwikiHomePaths {
  return {
    home,
    configFile: configPath(home),
    registryFile: wikisRegistryPath(home),
    wikisDir: wikisDir(home),
    templatesDir: templatesDir(home),
    logsDir: logsDir(home),
    wikiDir: (slug) => wikiDir(slug, home),
    wikiRepoDir: (slug) => wikiRepoDir(slug, home),
    wikiWorktreesDir: (slug) => wikiWorktreesDir(slug, home),
    wikiWorktreeDir: (slug, branchSlug) => wikiWorktreeDir(slug, branchSlug, home),
    wikiMetaDir: (slug) => wikiMetaDir(slug, home),
  };
}

/** Normalize a raw parsed `wikis.json` object into a schema-v2 `WikiRegistry`. */
export function parseWikiRegistry(raw: unknown): WikiRegistry {
  if (!raw || typeof raw !== 'object') {
    return { version: WIKI_REGISTRY_VERSION, wikis: [] };
  }
  const parsed = raw as Partial<WikiRegistry>;
  return {
    version: WIKI_REGISTRY_VERSION,
    wikis: Array.isArray(parsed.wikis) ? parsed.wikis : [],
  };
}
