import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WikiNotFoundError } from '../errors';
import { registerWiki } from '../store';
import type { WikiEntry } from '../types';
import { getConfigValue, readConfig, setConfigValue, showSystemEnabled } from './io';

// fixtures --------------------------------------------------------------------

let home: string;

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'diffwiki-cfg-'));
  process.env.DIFFWIKI_HOME = home;
});

afterEach(async () => {
  delete process.env.DIFFWIKI_HOME;
  await fs.rm(home, { recursive: true, force: true });
});

// integration -----------------------------------------------------------------

describe('given a Diffwiki home configuration file', () => {
  it('when no config.json exists yet, then reading returns an empty config and unset keys return undefined', async () => {
    // Act
    const cfg = await readConfig();
    const missing = await getConfigValue('missing');

    // Assert
    expect(cfg).toEqual({});
    expect(missing).toBeUndefined();
  });

  it('when setting defaultWiki to a registered wiki, then it persists and reads back cleanly', async () => {
    // Arrange
    await registerWiki(seedEntry('notes'));

    // Act
    await setConfigValue('defaultWiki', 'notes');

    // Assert
    expect(await getConfigValue('defaultWiki')).toBe('notes');
    expect(await readConfig()).toEqual({ defaultWiki: 'notes' });
  });

  it('when setting defaultWiki to an unregistered slug, then it rejects with WikiNotFoundError', async () => {
    // Act & Assert
    await expect(setConfigValue('defaultWiki', 'ghost')).rejects.toBeInstanceOf(WikiNotFoundError);
  });

  it('when toggling showSystem in config, then showSystemEnabled reflects the stored setting', async () => {
    // Assert (default)
    expect(await showSystemEnabled()).toBe(false);

    // Act
    await setConfigValue('showSystem', 'true');

    // Assert
    expect(await showSystemEnabled()).toBe(true);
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
