import os from 'node:os';
import path from 'node:path';

// api -------------------------------------------------------------------------

/** Root of all local diffwiki application state. Overridable via DIFFWIKI_HOME (used by tests). */
export function resolveHome(): string {
  const override = process.env.DIFFWIKI_HOME;
  return override && override.length > 0 ? override : path.join(os.homedir(), '.diffwiki');
}

export function wikisRegistryPath(home = resolveHome()): string {
  return path.join(home, 'wikis.json');
}

export function configPath(home = resolveHome()): string {
  return path.join(home, 'config.json');
}

export function wikisDir(home = resolveHome()): string {
  return path.join(home, 'wikis');
}

export function wikiDir(slug: string, home = resolveHome()): string {
  return path.join(wikisDir(home), slug);
}

/** Managed Git clone working tree for a remote or migrated wiki (`~/.diffwiki/wikis/<slug>/repo`). */
export function wikiRepoDir(slug: string, home = resolveHome()): string {
  return path.join(wikiDir(slug, home), 'repo');
}

/** Root directory for managed linked worktrees of a wiki (`~/.diffwiki/wikis/<slug>/worktrees`). */
export function wikiWorktreesDir(slug: string, home = resolveHome()): string {
  return path.join(wikiDir(slug, home), 'worktrees');
}

/** Managed linked worktree path for editing a non-active branch (`~/.diffwiki/wikis/<slug>/worktrees/<branch-slug>`). */
export function wikiWorktreeDir(slug: string, branch: string, home = resolveHome()): string {
  const safeBranch = branch
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '');
  return path.join(wikiWorktreesDir(slug, home), safeBranch || 'branch');
}

/** Legacy pre-0.27.0 centralized metadata mirror (`~/.diffwiki/wikis/<slug>/meta`); used only by migration. */
export function wikiMetaDir(slug: string, home = resolveHome()): string {
  return path.join(wikiDir(slug, home), 'meta');
}

/** Where authoring templates live (user-overridable), seeded by `diffwiki templates init`. */
export function templatesDir(home = resolveHome()): string {
  return path.join(home, 'templates');
}

export function logsDir(home = resolveHome()): string {
  return path.join(home, 'logs');
}

/** Legacy v1 paths inspected by the startup guard and `diffwiki migrate`. */
export function legacyRegistryPath(home = resolveHome()): string {
  return path.join(home, 'registry.json');
}

export function legacyCollectionsDir(home = resolveHome()): string {
  return path.join(home, 'collections');
}

export function legacyMetaDir(home = resolveHome()): string {
  return path.join(home, 'meta');
}
