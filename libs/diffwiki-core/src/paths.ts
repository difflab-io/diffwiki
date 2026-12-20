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

/** Source evidence mirrors and records for one wiki (`~/.diffwiki/wikis/<slug>/meta`). */
export function wikiMetaDir(slug: string, home = resolveHome()): string {
  return path.join(wikiDir(slug, home), 'meta');
}

/** Where authoring templates live (user-overridable), seeded by `diffwiki templates init`. */
export function templatesDir(home = resolveHome()): string {
  return path.join(home, 'templates');
}

export function pluginsDir(home = resolveHome()): string {
  return path.join(home, 'plugins');
}

export function pluginsRegistryPath(home = resolveHome()): string {
  return path.join(home, 'plugins.json');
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
