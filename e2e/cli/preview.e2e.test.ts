import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveProjectWiki, seedProjectHome, WikiSourceNotFoundError } from 'diffwiki-core';
import { findFreePort } from '../../apps/diffwiki/src/preview';

let root: string;
let globalHome: string;

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-prev-')));
  globalHome = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-global-')));
  await fs.writeFile(
    path.join(globalHome, 'wikis.json'),
    JSON.stringify({
      version: 2,
      wikis: [
        {
          id: `path:${path.join(globalHome, 'decoy')}#.`,
          slug: 'decoy',
          source: { kind: 'local' },
          path: path.join(globalHome, 'decoy'),
          repoRoot: path.join(globalHome, 'decoy'),
          subPath: '.',
          managed: true,
          writable: true,
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
    }),
    'utf8',
  );
  process.env.DIFFWIKI_HOME = globalHome;
});
afterEach(async () => {
  delete process.env.DIFFWIKI_HOME;
  await fs.rm(root, { recursive: true, force: true });
  await fs.rm(globalHome, { recursive: true, force: true });
});

describe('preview / export --project (shared seeding)', () => {
  it('seeds an ephemeral wikis.json from single-path diffwiki.yaml, ignoring global ~/.diffwiki', async () => {
    // Arrange
    await fs.mkdir(path.join(root, 'wiki'), { recursive: true });
    await fs.writeFile(path.join(root, 'diffwiki.yaml'), 'title: Guide\npath: wiki\n', 'utf8');

    // Act
    const entry = await resolveProjectWiki(root);
    const { home, wiki } = await seedProjectHome(root);
    const registry = JSON.parse(await fs.readFile(path.join(home, 'wikis.json'), 'utf8'));
    await fs.rm(home, { recursive: true, force: true });

    // Assert
    expect(entry?.path).toBe(path.join(root, 'wiki'));
    expect(home).not.toBe(globalHome);
    expect(registry.version).toBe(2);
    expect(registry.wikis.map((w: { slug: string }) => w.slug)).toEqual([wiki.slug]);
    expect(registry.wikis.map((w: { slug: string }) => w.slug)).not.toContain('decoy');
  });

  it('throws WikiSourceNotFoundError when neither diffwiki.yaml nor docs/ exists', async () => {
    // Arrange & Act & Assert
    await expect(seedProjectHome(root)).rejects.toBeInstanceOf(WikiSourceNotFoundError);
  });
});

describe('findFreePort', () => {
  it('returns the requested port when it is free', async () => {
    const seed = await findFreePort(4373);
    expect(await findFreePort(seed)).toBe(seed);
  });

  it('skips a busy port and returns the next free one', async () => {
    const base = await findFreePort(4501);
    const blocker = net.createServer();
    await new Promise<void>((resolve) => blocker.listen(base, '127.0.0.1', resolve));
    try {
      const got = await findFreePort(base);
      expect(got).toBeGreaterThan(base);
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  });
});
