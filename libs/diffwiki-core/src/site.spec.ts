import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildNavTree,
  buildWikis,
  registerWiki,
  resolvePage,
  resolveProjectWiki,
  resolveWikiSelection,
  seedProjectHome,
  updateWikiTitle,
  type WikiEntry,
} from './index';

let home: string;
let demoPath: string;

async function seedWiki(slug: string): Promise<WikiEntry> {
  const dir = path.join(home, 'wikis', slug, 'repo');
  await fs.mkdir(dir, { recursive: true });
  const entry: WikiEntry = {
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
  await registerWiki(entry);
  return entry;
}

beforeEach(async () => {
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-home-')));
  process.env.DIFFWIKI_HOME = home;
  const w = await seedWiki('demo');
  demoPath = w.path;
  await fs.mkdir(path.join(w.path, 'intro'), { recursive: true });
  await fs.writeFile(
    path.join(w.path, 'intro', 'index.md'),
    '---\ntitle: Intro\ntags:\n  - overview\n  - getting-started\n---\n# Intro\n\nHello world.\n',
  );
  await fs.mkdir(path.join(w.path, 'a', 'b', 'deep'), { recursive: true });
  await fs.writeFile(
    path.join(w.path, 'a', 'b', 'deep', 'index.md'),
    '---\ntitle: Deep\ntags:\n  - nested\n---\n# Deep\n\nDeep content.\n',
  );
  await fs.mkdir(path.join(w.path, 'folder', 'child'), { recursive: true });
  await fs.writeFile(path.join(w.path, 'folder', 'child', 'index.md'), '---\ntitle: Child\n---\n# Child\n');
  await fs.writeFile(path.join(w.path, 'index.md'), '---\ntitle: Demo Wiki\n---\n# Demo Wiki\n');
});

afterEach(async () => {
  delete process.env.DIFFWIKI_HOME;
  await fs.rm(home, { recursive: true, force: true });
});

describe('site builders (exporter data)', () => {
  it('buildNavTree yields a wiki with a linked article node', async () => {
    const nav = await buildNavTree();
    const demo = nav.find((w) => w.wiki.slug === 'demo');
    expect(demo).toBeDefined();
    expect(demo!.nodes.some((n) => n.path === '/demo/intro')).toBe(true);
  });

  it('sorts sibling articles by frontmatter `order` (overriding alphabetical)', async () => {
    const g = await seedWiki('guide');
    await fs.mkdir(path.join(g.path, 'zeta'), { recursive: true });
    await fs.mkdir(path.join(g.path, 'alpha'), { recursive: true });
    await fs.writeFile(path.join(g.path, 'zeta', 'index.md'), '---\ntitle: Zeta\norder: 1\n---\n# Zeta\n');
    await fs.writeFile(path.join(g.path, 'alpha', 'index.md'), '---\ntitle: Alpha\norder: 2\n---\n# Alpha\n');
    const nav = await buildNavTree();
    const guide = nav.find((w) => w.wiki.slug === 'guide')!;
    expect(guide.nodes.map((n) => n.path)).toEqual(['/guide/zeta', '/guide/alpha']);
  });

  it('buildWikis lists the wiki with title and writable state', async () => {
    const wikis = await buildWikis();
    const demo = wikis.find((w) => w.slug === 'demo');
    expect(demo).toBeDefined();
    expect(demo!.title).toBe('Demo Wiki');
    expect(demo!.writable).toBe(true);
  });

  it('resolvePage renders a flat doc with highlighted HTML + toc', async () => {
    const doc = await resolvePage('demo', 'intro');
    expect(doc?.kind).toBe('doc');
    if (doc?.kind === 'doc') {
      expect(doc.html).toContain('Hello world');
      expect(doc.title).toBe('Intro');
    }
  }, 30_000);

  it('resolvePage resolves a nested slug (a/b/deep)', async () => {
    const doc = await resolvePage('demo', 'a/b/deep');
    expect(doc?.kind).toBe('doc');
    if (doc?.kind === 'doc') {
      expect(doc.title).toBe('Deep');
      expect(doc.html).toContain('Deep content');
      expect(doc.slug).toBe('a/b/deep');
    }
  }, 30_000);

  it('resolvePage returns a listing for a folder with no index', async () => {
    const listing = await resolvePage('demo', 'folder');
    expect(listing?.kind).toBe('listing');
    if (listing?.kind === 'listing') {
      expect(listing.entries.some((e) => e.name === 'child')).toBe(true);
    }
  });

  it('resolvePage returns a root page or listing', async () => {
    const root = await resolvePage('demo', '');
    expect(root?.kind === 'doc' || root?.kind === 'listing').toBe(true);
  });

  it('resolvePage returns null for a missing wiki', async () => {
    const result = await resolvePage('ghost', 'whatever');
    expect(result).toBeNull();
  });

  it('resolvePage returns null for a missing slug (not a folder)', async () => {
    const result = await resolvePage('demo', 'no-such-article');
    expect(result).toBeNull();
  });

  it('resolvePage returns a root listing for an empty wiki', async () => {
    await fs.rm(demoPath, { recursive: true, force: true });
    await fs.mkdir(demoPath, { recursive: true });
    const root = await resolvePage('demo', '');
    expect(root?.kind).toBe('listing');
    if (root?.kind === 'listing') {
      expect(root.entries).toEqual([]);
    }
  });

  it('omits git branch info under DIFFWIKI_STATIC', async () => {
    process.env.DIFFWIKI_STATIC = '1';
    try {
      const wikis = await buildWikis();
      expect(wikis.every((w) => w.branch === undefined)).toBe(true);
    } finally {
      delete process.env.DIFFWIKI_STATIC;
    }
  });

  it('hides system-audience wikis by default and shows them when showSystem is enabled', async () => {
    const sysPath = path.join(home, 'wikis', 'transcripts', 'repo');
    await fs.mkdir(sysPath, { recursive: true });
    await registerWiki({
      id: `path:${sysPath}#.`,
      slug: 'transcripts',
      source: { kind: 'local' },
      path: sysPath,
      repoRoot: sysPath,
      subPath: '.',
      managed: true,
      writable: true,
      audience: 'system',
      createdAt: new Date().toISOString(),
    });
    const hidden = await buildWikis();
    expect(hidden.map((w) => w.slug)).not.toContain('transcripts');
    const shown = await buildWikis({ showSystem: true });
    expect(shown.map((w) => w.slug)).toContain('transcripts');
  });
});

describe('given static-export wiki selection globs', () => {
  const all = ['docs-public', 'docs-internal', 'notes', 'devtools'];

  it('when no flags are provided, then every candidate wiki is kept in order', () => {
    expect(resolveWikiSelection(all, {})).toEqual({ included: all, errors: [] });
  });

  it('when --filter and --exclude globs are applied, then matching subsets are returned cleanly', () => {
    expect(resolveWikiSelection(all, { filter: ['devtools'] }).included).toEqual(['devtools']);
    expect(resolveWikiSelection(all, { filter: ['docs-*'] }).included).toEqual(['docs-public', 'docs-internal']);
    expect(resolveWikiSelection(['a1', 'a2', 'abc'], { filter: ['a?'] }).included).toEqual(['a1', 'a2']);
    expect(resolveWikiSelection(all, { exclude: ['docs-internal', 'dev*'] })).toEqual({
      included: ['docs-public', 'notes'],
      errors: [],
    });
    expect(resolveWikiSelection(all, { filter: ['docs-*'], exclude: ['*-internal'] }).included).toEqual([
      'docs-public',
    ]);
  });

  it('when patterns match nothing or exclude every wiki, then clear errors are reported', () => {
    expect(resolveWikiSelection(all, { filter: ['nope-*'] }).errors[0]).toMatch(/--filter "nope-\*"/);
    expect(resolveWikiSelection(all, { exclude: ['ghost'] }).errors[0]).toMatch(/--exclude "ghost"/);
    expect(resolveWikiSelection(all, { filter: ['*'], exclude: ['*'] }).errors[0]).toMatch(/no wikis left/);
    expect(resolveWikiSelection([], {})).toEqual({ included: [], errors: [] });
    expect(resolveWikiSelection([], { filter: ['notes'] }).errors).toHaveLength(1);
  });
});

describe('given ephemeral preview/export home seeding from a repository directory', () => {
  let repoDir: string;

  beforeEach(async () => {
    repoDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-site-seed-')));
  });

  afterEach(async () => {
    await fs.rm(repoDir, { recursive: true, force: true });
  });

  it('when neither diffwiki.yaml nor docs/ exists, then seedProjectHome throws', async () => {
    await expect(seedProjectHome(repoDir)).rejects.toThrow();
  });

  it('when diffwiki.yaml defines a wiki path, then resolveProjectWiki and seedProjectHome build a temporary v2 home', async () => {
    await fs.mkdir(path.join(repoDir, 'wiki'), { recursive: true });
    await fs.writeFile(path.join(repoDir, 'diffwiki.yaml'), 'title: Acme Wiki\npath: wiki\n', 'utf8');

    const entry = await resolveProjectWiki(repoDir);
    const seeded = await seedProjectHome(repoDir);
    const registry = JSON.parse(await fs.readFile(path.join(seeded.home, 'wikis.json'), 'utf8'));
    const config = JSON.parse(await fs.readFile(path.join(seeded.home, 'config.json'), 'utf8'));
    await fs.rm(seeded.home, { recursive: true, force: true });

    expect(entry?.path).toBe(path.join(repoDir, 'wiki'));
    expect(entry?.title).toBe('Acme Wiki');
    expect(entry?.subPath).toBe('wiki');
    expect(registry.version).toBe(2);
    expect(registry.wikis).toHaveLength(1);
    expect(registry.wikis[0].path).toBe(path.join(repoDir, 'wiki'));
    expect(config.defaultWiki).toBe(seeded.wiki.slug);
  });
});

describe('given a remembered wiki whose root index.md defines its own frontmatter title', () => {
  it('when updated via updateWikiTitle, then wikis.json title takes precedence in buildWikis and buildNavTree', async () => {
    // Arrange
    const entry = await seedWiki('custom-title');
    await fs.writeFile(
      path.join(entry.path, 'index.md'),
      '---\ntitle: Root Frontmatter Title\n---\n\n# Root\n',
      'utf8',
    );

    // Act
    await updateWikiTitle('custom-title', 'Custom Display Name');
    const wikis = await buildWikis();
    const tree = await buildNavTree();

    // Assert
    expect(wikis.find((w) => w.slug === 'custom-title')?.title).toBe('Custom Display Name');
    expect(tree.find((t) => t.wiki.slug === 'custom-title')?.wiki.title).toBe('Custom Display Name');
  });
});
