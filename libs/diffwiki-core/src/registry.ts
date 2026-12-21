import fs from 'node:fs/promises';
import { atomicWriteFile } from './config';
import { DiffwikiError } from './errors';
import { ensureWikiMeta } from './meta';
import { assertHomeCurrent } from './migrate';
import { resolveHome, wikisRegistryPath } from './paths';
import type { WikiEntry, WikiRegistry } from './types';

// api -------------------------------------------------------------------------

export async function readRegistry(home = resolveHome()): Promise<WikiRegistry> {
  await assertHomeCurrent({ home });
  try {
    const parsed = JSON.parse(await fs.readFile(wikisRegistryPath(home), 'utf8')) as Partial<WikiRegistry>;
    return { version: 2, wikis: Array.isArray(parsed.wikis) ? parsed.wikis : [] };
  } catch (err) {
    if (isMissing(err)) {
      return { version: 2, wikis: [] };
    }
    throw err;
  }
}

export async function writeRegistry(registry: WikiRegistry, home = resolveHome()): Promise<void> {
  await fs.mkdir(home, { recursive: true });
  await atomicWriteFile(wikisRegistryPath(home), `${JSON.stringify({ version: 2, wikis: registry.wikis }, null, 2)}\n`);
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
  if (!entry.writable) return;
  try {
    await fs.access(entry.path);
  } catch {
    return;
  }
  try {
    await ensureWikiMeta(entry);
  } catch (err) {
    throw new DiffwikiError(
      `Wiki ${entry.slug} registered, but metadata setup failed: ${String(err)}. Repair with: diffwiki meta init ${entry.slug}`,
    );
  }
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
