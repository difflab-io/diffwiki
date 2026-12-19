import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  findWiki,
  getConfigValue,
  listWikis,
  readConfig,
  readRegistry,
  registerWiki,
  resolveHome,
  setConfigValue,
  unregisterWiki,
  type WikiEntry,
} from '../src/index';

let home: string;

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'diffwiki-'));
  process.env.DIFFWIKI_HOME = home;
});

afterEach(async () => {
  delete process.env.DIFFWIKI_HOME;
  await fs.rm(home, { recursive: true, force: true });
});

const entry = (slug: string): WikiEntry => ({
  id: `path:${path.join(home, 'wikis', slug, 'repo')}#.`,
  slug,
  source: { kind: 'local' },
  path: path.join(home, 'wikis', slug, 'repo'),
  repoRoot: path.join(home, 'wikis', slug, 'repo'),
  subPath: '.',
  managed: true,
  writable: true,
  createdAt: '2026-01-01T00:00:00.000Z',
});

describe('paths', () => {
  it('resolves home from DIFFWIKI_HOME', () => {
    expect(resolveHome()).toBe(home);
  });
});

describe('config', () => {
  it('returns {} when no config file exists', async () => {
    expect(await readConfig()).toEqual({});
  });

  it('round-trips a value', async () => {
    await registerWiki(entry('notes'));
    await setConfigValue('defaultWiki', 'notes');
    expect(await getConfigValue('defaultWiki')).toBe('notes');
    expect(await readConfig()).toEqual({ defaultWiki: 'notes' });
  });

  it('returns undefined for an unset key', async () => {
    expect(await getConfigValue('missing')).toBeUndefined();
  });
});

describe('registry', () => {
  it('starts empty', async () => {
    expect(await readRegistry()).toEqual({ version: 2, wikis: [] });
    expect(await listWikis()).toEqual([]);
  });

  it('registers, finds, replaces, and unregisters', async () => {
    await registerWiki(entry('a'));
    await registerWiki(entry('b'));
    expect((await listWikis()).map((w) => w.slug).sort()).toEqual(['a', 'b']);

    const replaced = { ...entry('a'), path: '/somewhere/else' };
    await registerWiki(replaced);
    expect((await findWiki('a'))?.path).toBe('/somewhere/else');
    expect(await listWikis()).toHaveLength(2);

    await unregisterWiki('a');
    expect(await findWiki('a')).toBeUndefined();
    expect(await listWikis()).toHaveLength(1);
  });
});
