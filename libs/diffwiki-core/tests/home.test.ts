import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HomeVersionTooNewError } from '../src/errors';
import { ensureHome } from '../src/home';
import { CORE_VERSION } from '../src/migrate';
import { resolveHome } from '../src/paths';

let home: string;

beforeEach(async () => {
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-home-init-')));
  process.env.DIFFWIKI_HOME = home;
});

afterEach(async () => {
  delete process.env.DIFFWIKI_HOME;
  await fs.rm(home, { recursive: true, force: true });
});

describe('ensureHome', () => {
  it('creates the home tree and seeds registry + versioned config on a fresh home', async () => {
    // Act
    await ensureHome();

    // Assert
    expect(resolveHome()).toBe(home);
    for (const dir of ['collections', 'plugins', 'templates']) {
      await expect(fs.access(path.join(home, dir))).resolves.toBeUndefined();
    }
    const registry = JSON.parse(await fs.readFile(path.join(home, 'registry.json'), 'utf8'));
    expect(registry).toEqual({ version: 1, collections: [] });
    const config = JSON.parse(await fs.readFile(path.join(home, 'config.json'), 'utf8'));
    expect(config).toEqual({ version: CORE_VERSION });
  });

  it('never clobbers existing user data', async () => {
    // Arrange
    await fs.mkdir(path.join(home, 'collections'), { recursive: true });
    await fs.writeFile(
      path.join(home, 'registry.json'),
      JSON.stringify({ version: 1, collections: [{ name: 'x', type: 'global', path: '/tmp/x' }] }),
      'utf8',
    );
    await fs.writeFile(path.join(home, 'config.json'), JSON.stringify({ editor: 'code' }), 'utf8');

    // Act
    await ensureHome();

    // Assert
    const registry = JSON.parse(await fs.readFile(path.join(home, 'registry.json'), 'utf8'));
    expect(registry.collections).toEqual([{ name: 'x', type: 'global', path: '/tmp/x' }]);
    const config = JSON.parse(await fs.readFile(path.join(home, 'config.json'), 'utf8'));
    expect(config).toEqual({ editor: 'code', version: CORE_VERSION });
  });

  it('is idempotent', async () => {
    // Act
    await ensureHome();
    await ensureHome();

    // Assert
    const registry = JSON.parse(await fs.readFile(path.join(home, 'registry.json'), 'utf8'));
    expect(registry.collections).toEqual([]);
  });

  it('rejects homes newer than the current CLI without mutating disk', async () => {
    // Arrange
    await fs.writeFile(path.join(home, 'config.json'), JSON.stringify({ version: '99.0.0' }), 'utf8');

    // Act & Assert
    await expect(ensureHome()).rejects.toBeInstanceOf(HomeVersionTooNewError);
    const config = JSON.parse(await fs.readFile(path.join(home, 'config.json'), 'utf8'));
    expect(config).toEqual({ version: '99.0.0' });
  });
});
