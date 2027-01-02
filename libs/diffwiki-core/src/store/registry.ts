/**
 * Schema-v2 `~/.diffwiki/wikis.json` registry persistence.
 *
 * Strictly scoped to store registry I/O and version guarding — domain hooks
 * (such as `.meta/` initialization) live in higher-level services.
 *
 * @module
 */

import fs from 'node:fs/promises';
import { atomicWriteFile } from '@diffwiki/tsutils/server/fsx';
import type { WikiEntry, WikiRegistry } from '../types';
import { assertHomeCurrent } from './migrate';
import { resolveHome, wikisRegistryPath } from './paths';
import { parseWikiRegistry, WIKI_REGISTRY_VERSION } from './schema';

// api -------------------------------------------------------------------------

export async function readRegistry(home = resolveHome()): Promise<WikiRegistry> {
  await assertHomeCurrent({ home });
  try {
    return parseWikiRegistry(JSON.parse(await fs.readFile(wikisRegistryPath(home), 'utf8')));
  } catch (err) {
    if (isMissing(err)) {
      return { version: WIKI_REGISTRY_VERSION, wikis: [] };
    }
    throw err;
  }
}

export async function writeRegistry(registry: WikiRegistry, home = resolveHome()): Promise<void> {
  await fs.mkdir(home, { recursive: true });
  await atomicWriteFile(
    wikisRegistryPath(home),
    `${JSON.stringify({ version: WIKI_REGISTRY_VERSION, wikis: registry.wikis }, null, 2)}\n`,
  );
}

/** Insert or replace the wiki entry with the same slug. */
export async function registerWiki(entry: WikiEntry, home = resolveHome()): Promise<void> {
  const registry = await readRegistry(home);
  const index = registry.wikis.findIndex((w) => w.slug === entry.slug);
  if (index >= 0) {
    registry.wikis[index] = entry;
  } else {
    registry.wikis.push(entry);
  }
  await writeRegistry(registry, home);
}

export async function unregisterWiki(slug: string, home = resolveHome()): Promise<void> {
  const registry = await readRegistry(home);
  registry.wikis = registry.wikis.filter((w) => w.slug !== slug);
  await writeRegistry(registry, home);
}

// helpers ---------------------------------------------------------------------

function isMissing(err: unknown): boolean {
  return (err as NodeJS.ErrnoException)?.code === 'ENOENT';
}
