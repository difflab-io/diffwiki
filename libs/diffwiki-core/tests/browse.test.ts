import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ArticleNotFoundError,
  buildArticleTree,
  InvalidTargetError,
  listArticleTree,
  readArticle,
  registerWiki,
  WikiNotFoundError,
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

async function seedWiki(slug: string, dir?: string): Promise<WikiEntry> {
  const wikiPath = dir ?? path.join(home, 'wikis', slug, 'repo');
  await fs.mkdir(wikiPath, { recursive: true });
  const entry: WikiEntry = {
    id: `path:${wikiPath}#.`,
    slug,
    source: { kind: 'local' },
    path: wikiPath,
    repoRoot: wikiPath,
    subPath: '.',
    managed: dir === undefined,
    writable: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  await registerWiki(entry);
  return entry;
}

describe('buildArticleTree (pure)', () => {
  it('nests dirs, dirs-first + alpha, slugs on leaves', () => {
    const tree = buildArticleTree(['b.md', 'a/inner.md', 'a/deep/x.mdx']);
    expect(tree.map((n) => n.name)).toEqual(['a', 'b']);
    const a = tree[0];
    expect(a.children?.map((n) => n.name)).toEqual(['deep', 'inner']);
    const inner = a.children?.find((n) => n.name === 'inner');
    expect(inner?.slug).toBe('a/inner');
    const x = a.children?.find((n) => n.name === 'deep')?.children?.[0];
    expect(x?.slug).toBe('a/deep/x');
  });

  it('drops index/README files and gives folders a navigable slug', () => {
    const tree = buildArticleTree(['index.md', 'a/README.md', 'a/x.md']);
    expect(tree.map((n) => n.name)).toEqual(['a']);
    expect(tree[0].slug).toBe('a');
    expect(tree[0].children?.map((n) => n.name)).toEqual(['x']);
  });
});

describe('listArticleTree', () => {
  it('reads titles from frontmatter and nests', async () => {
    const w = await seedWiki('notes');
    await fs.mkdir(path.join(w.path, 'guide'), { recursive: true });
    await fs.writeFile(path.join(w.path, 'intro.md'), '---\ntitle: Intro\n---\n# hi');
    await fs.writeFile(path.join(w.path, 'guide', 'setup.mdx'), '---\ntitle: Setup\n---\n# s');
    const tree = await listArticleTree('notes');
    expect(tree.find((n) => n.name === 'guide')?.children?.[0].title).toBe('Setup');
    expect(tree.find((n) => n.name === 'intro')?.title).toBe('Intro');
  });

  it('handles a wiki registered OUTSIDE ~/.diffwiki/wikis', async () => {
    const repo = await fs.mkdtemp(path.join(os.tmpdir(), 'repo-'));
    try {
      const wiki = path.join(repo, 'docs', 'wiki');
      await fs.mkdir(wiki, { recursive: true });
      await fs.writeFile(path.join(wiki, 'a.md'), '# a');
      await seedWiki('ext', wiki);
      const tree = await listArticleTree('ext');
      expect(tree.map((n) => n.slug)).toEqual(['a']);
    } finally {
      await fs.rm(repo, { recursive: true, force: true });
    }
  });

  it('throws for an unknown wiki', async () => {
    await expect(listArticleTree('ghost')).rejects.toBeInstanceOf(WikiNotFoundError);
  });
});

describe('readArticle', () => {
  it('resolves .md/.mdx, strips frontmatter, returns tags', async () => {
    const w = await seedWiki('notes');
    await fs.writeFile(path.join(w.path, 'hello.md'), '---\ntitle: Hi\ntags: [x, y]\n---\n# body\ntext');
    const art = await readArticle('notes', 'hello');
    expect(art.title).toBe('Hi');
    expect(art.tags).toEqual(['x', 'y']);
    expect(art.body).toContain('body');
  });

  it('rejects path traversal and missing files', async () => {
    await seedWiki('notes');
    await expect(readArticle('notes', '../secret')).rejects.toBeInstanceOf(InvalidTargetError);
    await expect(readArticle('notes', 'nope')).rejects.toBeInstanceOf(ArticleNotFoundError);
  });

  it('resolves a folder index and the wiki-root index', async () => {
    const w = await seedWiki('notes');
    await fs.writeFile(path.join(w.path, 'index.md'), '---\ntitle: Home\n---\n# home');
    await fs.mkdir(path.join(w.path, 'guide'), { recursive: true });
    await fs.writeFile(path.join(w.path, 'guide', 'index.md'), '---\ntitle: Guide\n---\n# g');

    const root = await readArticle('notes', '');
    expect(root.title).toBe('Home');

    const guide = await readArticle('notes', 'guide');
    expect(guide.title).toBe('Guide');
    expect(guide.slug).toBe('guide');
  });
});
