import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildLinkGraph,
  buildPublishableGraph,
  clearServerLayoutCache,
  computeGraphLayout,
  computeGraphLayouts,
  invalidateLinkGraph,
  localGraph,
  type LinkGraph,
} from './index';

let home: string;

async function seed(homeDir: string): Promise<void> {
  const notes = path.join(homeDir, 'wikis', 'notes', 'repo');
  const guide = path.join(notes, 'guide');
  const manual = path.join(notes, 'manual');
  const refs = path.join(homeDir, 'wikis', 'refs', 'repo');
  await fs.mkdir(guide, { recursive: true });
  await fs.mkdir(manual, { recursive: true });
  await fs.mkdir(refs, { recursive: true });

  await fs.writeFile(
    path.join(notes, 'intro.md'),
    `---\ntitle: Intro\n---\n\n# Intro\n\nSee [setup](/notes/guide/setup) and [alpha](./alpha) and [spec](/refs/spec) and [external](https://example.com) and [dead](/notes/missing).\n`,
    'utf8',
  );
  await fs.writeFile(
    path.join(notes, 'alpha.md'),
    `---\ntitle: Alpha\ntags:\n  - howto\n---\n\n# Alpha\n\nBack to [intro](./intro.md).\n`,
    'utf8',
  );
  await fs.writeFile(
    path.join(guide, 'setup.md'),
    `---\ntitle: Setup\ntags:\n  - howto\n---\n\n# Setup\n\nReturn to [intro](../intro).\n`,
    'utf8',
  );
  await fs.writeFile(
    path.join(manual, 'index.md'),
    `---\ntitle: Manual\n---\n\n# Manual\n\nRead the [deep dive](./deep).\n`,
    'utf8',
  );
  await fs.writeFile(
    path.join(manual, 'deep.md'),
    `---\ntitle: Deep\n---\n\n# Deep\n\nA subpage of the manual.\n`,
    'utf8',
  );
  await fs.writeFile(
    path.join(refs, 'spec.md'),
    `---\ntitle: Spec\n---\n\n# Spec\n\nAn out-of-wiki reference.\n`,
    'utf8',
  );

  const registry = {
    version: 2,
    wikis: [
      {
        id: `path:${notes}#.`,
        slug: 'notes',
        source: { kind: 'local' },
        path: notes,
        repoRoot: notes,
        subPath: '.',
        managed: true,
        writable: true,
        createdAt: new Date().toISOString(),
      },
      {
        id: `path:${refs}#.`,
        slug: 'refs',
        source: { kind: 'local' },
        path: refs,
        repoRoot: refs,
        subPath: '.',
        managed: true,
        writable: true,
        createdAt: new Date().toISOString(),
      },
    ],
  };
  await fs.writeFile(path.join(homeDir, 'wikis.json'), JSON.stringify(registry), 'utf8');
  await fs.writeFile(path.join(homeDir, 'config.json'), JSON.stringify({ defaultWiki: 'notes' }), 'utf8');
}

beforeAll(async () => {
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-graph-')));
  process.env.DIFFWIKI_HOME = home;
  await seed(home);
  invalidateLinkGraph();
});

afterAll(async () => {
  invalidateLinkGraph();
  if (home) await fs.rm(home, { recursive: true, force: true });
});

describe('given a seeded multi-wiki store', () => {
  describe('when building the full link graph with buildLinkGraph', () => {
    it('then it emits one node per article including folder index pages', { timeout: 30_000 }, async () => {
      // Arrange / Act
      const g = await buildLinkGraph();

      // Assert
      const ids = g.nodes
        .filter((n) => n.kind === 'article')
        .map((n) => n.id)
        .sort();
      expect(ids).toEqual([
        'notes/alpha',
        'notes/guide/setup',
        'notes/intro',
        'notes/manual',
        'notes/manual/deep',
        'refs/spec',
      ]);
    });

    it('then a folder index page links to its subpages', async () => {
      // Arrange / Act
      const g = await buildLinkGraph();

      // Assert
      const manual = g.nodes.find((n) => n.id === 'notes/manual');
      expect(manual).toMatchObject({ kind: 'article', wiki: 'notes', slug: 'manual', title: 'Manual' });
      expect(g.edges).toContainEqual({ source: 'notes/manual', target: 'notes/manual/deep', kind: 'link' });
      expect(localGraph(g, 'notes/manual').nodes.map((n) => n.id)).toContain('notes/manual/deep');
    });

    it('then route, relative, cross-wiki, and parent links resolve while external and dead links drop', async () => {
      // Arrange / Act
      const g = await buildLinkGraph();

      // Assert
      const edges = g.edges
        .filter((e) => e.kind === 'link')
        .map((e) => `${e.source}->${e.target}`)
        .sort();
      expect(edges).toEqual([
        'notes/alpha->notes/intro',
        'notes/guide/setup->notes/intro',
        'notes/intro->notes/alpha',
        'notes/intro->notes/guide/setup',
        'notes/intro->refs/spec',
        'notes/manual->notes/manual/deep',
      ]);
      expect(edges).not.toContain('notes/intro->notes/missing');
    });

    it('then distinct tags produce tag hub nodes with membership edges', async () => {
      // Arrange / Act
      const g = await buildLinkGraph();

      // Assert
      expect(g.nodes.find((n) => n.id === 'tag:howto')).toMatchObject({
        kind: 'tag',
        wiki: '',
        slug: '',
        title: '#howto',
      });
      const tagEdges = g.edges
        .filter((e) => e.kind === 'tag')
        .map((e) => `${e.source}->${e.target}`)
        .sort();
      expect(tagEdges).toEqual(['notes/alpha->tag:howto', 'notes/guide/setup->tag:howto']);
    });
  });

  describe('when slicing local neighbourhoods from the built graph', () => {
    it('then an untagged page keeps its direct link neighbours', async () => {
      // Arrange
      const g = await buildLinkGraph();

      // Act
      const local = localGraph(g, 'notes/intro');

      // Assert
      expect(local.focus).toBe('notes/intro');
      expect(local.nodes.map((n) => n.id).sort()).toEqual([
        'notes/alpha',
        'notes/guide/setup',
        'notes/intro',
        'refs/spec',
      ]);
    });

    it('then a tagged page includes its tag hub and 2-hop co-tagged siblings', async () => {
      // Arrange
      const g = await buildLinkGraph();

      // Act
      const local = localGraph(g, 'notes/alpha');

      // Assert
      const ids = local.nodes.map((n) => n.id).sort();
      expect(ids).toContain('notes/intro');
      expect(ids).toContain('tag:howto');
      expect(ids).toContain('notes/guide/setup');
      expect(local.edges).toContainEqual({ source: 'notes/guide/setup', target: 'tag:howto', kind: 'tag' });
    });

    it('then an include set prunes neighbours outside the selected wikis', async () => {
      // Arrange
      const g = await buildLinkGraph();
      expect(localGraph(g, 'notes/intro').nodes.map((n) => n.id)).toContain('refs/spec');

      // Act
      const scoped = localGraph(g, 'notes/intro', new Set(['notes']));

      // Assert
      expect(scoped.nodes.map((n) => n.id).sort()).toEqual(['notes/alpha', 'notes/guide/setup', 'notes/intro']);
      expect(scoped.edges.every((e) => !e.source.startsWith('refs/') && !e.target.startsWith('refs/'))).toBe(true);
    });
  });
});

describe('given buildPublishableGraph with private, draft, and system content', () => {
  it('when building in staticMode, then private, draft, system, private-folder children, dangling links, and private-only tags are excluded', async () => {
    // Arrange
    const pubHome = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-pub-graph-')));
    const prevHome = process.env.DIFFWIKI_HOME;
    try {
      const notes = path.join(pubHome, 'wikis', 'notes', 'repo');
      const secretFolder = path.join(notes, 'secret-folder');
      const sysDir = path.join(pubHome, 'wikis', 'sys', 'repo');
      await fs.mkdir(secretFolder, { recursive: true });
      await fs.mkdir(sysDir, { recursive: true });

      await fs.writeFile(
        path.join(notes, 'public-doc.md'),
        `---\ntitle: Public Doc\ntags: [shared, public-only]\n---\n\nSee [draft](./draft-doc), [private](./private-doc), and [hidden child](./secret-folder/child).\n`,
        'utf8',
      );
      await fs.writeFile(
        path.join(notes, 'draft-doc.md'),
        `---\ntitle: Draft Doc\nstatus: draft\ntags: [shared, draft-secret]\n---\n\nDraft content linking to [public](./public-doc).\n`,
        'utf8',
      );
      await fs.writeFile(
        path.join(notes, 'private-doc.md'),
        `---\ntitle: Private Doc\naudience: private\ntags: [private-secret]\n---\n\nPrivate content.\n`,
        'utf8',
      );
      await fs.writeFile(
        path.join(secretFolder, 'index.md'),
        `---\ntitle: Secret Folder\naudience: private\n---\n\nPrivate folder index.\n`,
        'utf8',
      );
      await fs.writeFile(
        path.join(secretFolder, 'child.md'),
        `---\ntitle: Public Child In Private Folder\ntags: [folder-secret]\n---\n\nShould still be skipped.\n`,
        'utf8',
      );
      await fs.writeFile(
        path.join(sysDir, 'internal.md'),
        `---\ntitle: System Internal\ntags: [sys-only]\n---\n\nSystem wiki page.\n`,
        'utf8',
      );

      const now = new Date().toISOString();
      await fs.writeFile(
        path.join(pubHome, 'wikis.json'),
        JSON.stringify({
          version: 2,
          wikis: [
            {
              id: `path:${notes}#.`,
              slug: 'notes',
              source: { kind: 'local' },
              path: notes,
              repoRoot: notes,
              subPath: '.',
              managed: true,
              writable: true,
              createdAt: now,
            },
            {
              id: `path:${sysDir}#.`,
              slug: 'sys',
              source: { kind: 'local' },
              path: sysDir,
              repoRoot: sysDir,
              subPath: '.',
              managed: true,
              writable: true,
              audience: 'system',
              createdAt: now,
            },
          ],
        }),
        'utf8',
      );
      process.env.DIFFWIKI_HOME = pubHome;

      // Act
      const graph = await buildPublishableGraph({ staticMode: true });

      // Assert
      const nodeIds = graph.nodes.map((n) => n.id);
      expect(nodeIds).toContain('notes/public-doc');
      expect(nodeIds).toContain('tag:shared');
      expect(nodeIds).toContain('tag:public-only');
      expect(nodeIds).not.toContain('notes/draft-doc');
      expect(nodeIds).not.toContain('notes/private-doc');
      expect(nodeIds).not.toContain('notes/secret-folder');
      expect(nodeIds).not.toContain('notes/secret-folder/child');
      expect(nodeIds).not.toContain('sys/internal');
      expect(nodeIds).not.toContain('tag:draft-secret');
      expect(nodeIds).not.toContain('tag:private-secret');
      expect(nodeIds).not.toContain('tag:folder-secret');
      expect(nodeIds).not.toContain('tag:sys-only');
      expect(graph.edges.every((e) => nodeIds.includes(e.source) && nodeIds.includes(e.target))).toBe(true);
      expect(graph.revision).toMatch(/^[0-9a-f]{16}$/);
      expect(graph.layouts).toBeDefined();
      expect(Object.keys(graph.layouts!.proximity)).toEqual(['notes/public-doc']);
      expect(Object.keys(graph.layouts!.hubs).sort()).toEqual(nodeIds.sort());
    } finally {
      process.env.DIFFWIKI_HOME = prevHome;
      await fs.rm(pubHome, { recursive: true, force: true });
    }
  });
});

describe('given precomputed server layouts', () => {
  it('when buildLinkGraph runs, then revision and deterministic finite layouts for proximity and hubs are attached', async () => {
    // Arrange
    invalidateLinkGraph();

    // Act
    const first = await buildLinkGraph();
    invalidateLinkGraph();
    const second = await buildLinkGraph();

    // Assert
    expect(first.revision).toMatch(/^[0-9a-f]{16}$/);
    expect(second.revision).toBe(first.revision);
    expect(first.layouts).toBeDefined();
    expect(second.layouts).toEqual(first.layouts);
    for (const node of first.nodes.filter((n) => n.kind === 'article')) {
      const pt = first.layouts!.proximity[node.id];
      expect(pt, `proximity coord missing for ${node.id}`).toBeDefined();
      expect(Number.isFinite(pt.x)).toBe(true);
      expect(Number.isFinite(pt.y)).toBe(true);
    }
    for (const node of first.nodes) {
      const pt = first.layouts!.hubs[node.id];
      expect(pt, `hubs coord missing for ${node.id}`).toBeDefined();
      expect(Number.isFinite(pt.x)).toBe(true);
      expect(Number.isFinite(pt.y)).toBe(true);
    }
  });

  it('when computeGraphLayouts runs twice for the same revision, then it reuses the cached layouts until cleared', async () => {
    // Arrange
    clearServerLayoutCache();
    const g = await buildLinkGraph();
    const input: LinkGraph = { nodes: g.nodes, edges: g.edges, revision: g.revision };

    // Act
    const first = computeGraphLayouts(input);
    const second = computeGraphLayouts(input);
    clearServerLayoutCache();
    const third = computeGraphLayouts(input);

    // Assert
    expect(second).toBe(first);
    expect(third).not.toBe(first);
    expect(third).toEqual(first);
  });

  it('when laying out a 500-article graph with dense shared tags, then computation is deterministic and completes fast', () => {
    // Arrange
    const articleCount = 500;
    const tagCount = 10;
    const nodes: LinkGraph['nodes'] = [];
    const edges: LinkGraph['edges'] = [];
    for (let t = 0; t < tagCount; t++) {
      nodes.push({ id: `tag:t${t}`, kind: 'tag', wiki: '', slug: '', title: `#t${t}` });
    }
    for (let i = 0; i < articleCount; i++) {
      const id = `w/doc-${i}`;
      nodes.push({ id, kind: 'article', wiki: 'w', slug: `doc-${i}`, title: `Doc ${i}` });
      if (i > 0) edges.push({ source: id, target: `w/doc-${i - 1}`, kind: 'link' });
      edges.push({ source: id, target: `tag:t${i % tagCount}`, kind: 'tag' });
      edges.push({ source: id, target: `tag:t${(i * 3) % tagCount}`, kind: 'tag' });
    }
    const large: LinkGraph = { nodes, edges };
    const shuffled: LinkGraph = { nodes: [...nodes].reverse(), edges: [...edges].reverse() };

    // Act
    const startedAt = performance.now();
    const layoutA = computeGraphLayout(large, 'proximity');
    const elapsedMs = performance.now() - startedAt;
    const layoutB = computeGraphLayout(shuffled, 'proximity');

    // Assert
    expect(Object.keys(layoutA)).toHaveLength(articleCount);
    expect(layoutB).toEqual(layoutA);
    expect(elapsedMs, `500-article proximity layout took ${Math.round(elapsedMs)}ms`).toBeLessThan(3_000);
  });
});
