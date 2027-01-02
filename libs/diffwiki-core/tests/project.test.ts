import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readProjectConfig, readSiteConfig } from '../src/config';
import { resolveProjectWiki, seedProjectHome } from '../src/site';

describe('project config (single-path diffwiki.yaml)', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-proj-')));
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  const write = (yaml: string) => fs.writeFile(path.join(dir, 'diffwiki.yaml'), yaml, 'utf8');

  describe('given no diffwiki.yaml', () => {
    it('then readProjectConfig returns undefined', async () => {
      // Arrange & Act
      const cfg = await readProjectConfig(dir);

      // Assert
      expect(cfg).toBeUndefined();
    });

    it('then seedProjectHome throws when neither diffwiki.yaml nor docs/ exists', async () => {
      // Arrange & Act & Assert
      await expect(seedProjectHome(dir)).rejects.toThrow();
    });
  });

  describe('given a single-path diffwiki.yaml with site and context', () => {
    beforeEach(async () => {
      await fs.mkdir(path.join(dir, 'wiki'), { recursive: true });
      await write(
        [
          'title: Acme Wiki',
          'path: wiki',
          'site:',
          '  repo: https://example.com/repo',
          '  copyright:',
          '    text: © 2026 Acme, Inc.',
          '    url: https://acme.example',
          '  home:',
          '    tagline: hello',
          '    cards:',
          '      - icon: rocket',
          '        title: Getting Started',
          '        subtitle: Start here',
          '        link: /acme/getting-started',
          '      - title: No Icon',
          '        link: /acme/x',
          'context:',
          '  wikis:',
          '    - acme',
          '  paths:',
          '    - api-docs',
        ].join('\n'),
      );
    });

    it('then parses title, path, site, and context cleanly', async () => {
      // Arrange & Act
      const cfg = await readProjectConfig(dir);

      // Assert
      expect(cfg?.title).toBe('Acme Wiki');
      expect(cfg?.path).toBe('wiki');
      expect(cfg?.site?.repo).toBe('https://example.com/repo');
      expect(cfg?.site?.copyright).toEqual({ text: '© 2026 Acme, Inc.', url: 'https://acme.example' });
      expect(cfg?.site?.home?.tagline).toBe('hello');
      expect(cfg?.site?.home?.cards).toEqual([
        { icon: 'rocket', title: 'Getting Started', subtitle: 'Start here', link: '/acme/getting-started' },
        { title: 'No Icon', link: '/acme/x' },
      ]);
      expect(cfg?.context).toEqual({ wikis: ['acme'], paths: ['api-docs'] });
    });

    it('then resolveProjectWiki returns a single WikiEntry pointing at the configured path', async () => {
      // Arrange & Act
      const entry = await resolveProjectWiki(dir);

      // Assert
      expect(entry?.path).toBe(path.join(dir, 'wiki'));
      expect(entry?.title).toBe('Acme Wiki');
      expect(entry?.subPath).toBe('wiki');
    });

    it('then seedProjectHome writes wikis.json and config.json with defaultWiki', async () => {
      // Arrange & Act
      const seeded = await seedProjectHome(dir);
      const registry = JSON.parse(await fs.readFile(path.join(seeded.home, 'wikis.json'), 'utf8'));
      const config = JSON.parse(await fs.readFile(path.join(seeded.home, 'config.json'), 'utf8'));
      await fs.rm(seeded.home, { recursive: true, force: true });

      // Assert
      expect(registry.version).toBe(2);
      expect(registry.wikis).toHaveLength(1);
      expect(registry.wikis[0].path).toBe(path.join(dir, 'wiki'));
      expect(config.defaultWiki).toBe(seeded.wiki.slug);
    });
  });

  describe('given site.copyright as a bare string and no site block', () => {
    it('then parses bare copyright string and defaults missing site block to {}', async () => {
      // Arrange
      await write(['path: docs', 'site:', '  copyright: © 2026 Acme, Inc.'].join('\n'));

      // Act
      const withCopyright = (await readProjectConfig(dir))?.site?.copyright;
      await write('path: docs\n');
      const emptySite = await readSiteConfig(dir);

      // Assert
      expect(withCopyright).toEqual({ text: '© 2026 Acme, Inc.' });
      expect(emptySite).toEqual({});
    });
  });
});
