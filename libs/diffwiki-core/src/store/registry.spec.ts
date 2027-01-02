import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WikiEntry } from '../types';
import { findWiki, listWikis } from '../wikis';
import { resolveHome } from './paths';
import { readRegistry, registerWiki, unregisterWiki } from './registry';

// fixtures --------------------------------------------------------------------

let home: string;

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'diffwiki-reg-'));
  process.env.DIFFWIKI_HOME = home;
});

afterEach(async () => {
  delete process.env.DIFFWIKI_HOME;
  await fs.rm(home, { recursive: true, force: true });
});

// integration -----------------------------------------------------------------

describe('given a Diffwiki store home and schema-v2 wikis.json registry', () => {
  it('when DIFFWIKI_HOME is set, then resolveHome points to that store directory', () => {
    // Act & Assert
    expect(resolveHome()).toBe(home);
  });

  it('when no wikis have been registered yet, then the registry starts empty at version 2', async () => {
    // Act & Assert
    expect(await readRegistry()).toEqual({ version: 2, wikis: [] });
    expect(await listWikis()).toEqual([]);
  });

  it('when registering, replacing, and unregistering wikis, then wikis.json stays consistent', async () => {
    // Arrange & Act
    await registerWiki(seedEntry('a'));
    await registerWiki(seedEntry('b'));
    const initialSlugs = (await listWikis()).map((w) => w.slug).sort();

    await registerWiki({ ...seedEntry('a'), path: '/somewhere/else' });
    const replaced = await findWiki('a');
    const afterReplaceCount = (await listWikis()).length;

    await unregisterWiki('a');

    // Assert
    expect(initialSlugs).toEqual(['a', 'b']);
    expect(replaced?.path).toBe('/somewhere/else');
    expect(afterReplaceCount).toBe(2);
    expect(await findWiki('a')).toBeUndefined();
    expect(await listWikis()).toHaveLength(1);
  });
});

// helpers ---------------------------------------------------------------------

function seedEntry(slug: string): WikiEntry {
  const dir = path.join(home, 'wikis', slug, 'repo');
  return {
    id: `path:${dir}#.`,
    slug,
    source: { kind: 'local' },
    path: dir,
    repoRoot: dir,
    subPath: '.',
    managed: true,
    writable: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}
