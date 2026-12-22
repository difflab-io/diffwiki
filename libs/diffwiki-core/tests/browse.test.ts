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

describe('given directory articles with colocated .meta/ and nested child articles', () => {
  describe('when building the article tree', () => {
    it('then index-only directories are leaves', () => {
      // Arrange
      const paths = ['b/index.md', 'a/inner/index.md', 'a/deep/x/index.mdx'];

      // Act
      const tree = buildArticleTree(paths);

      // Assert
      const b = tree.find((n) => n.name === 'b');
      expect(b).toEqual({ name: 'b', title: 'b', slug: 'b' });
      expect(b?.children).toBeUndefined();
      const inner = tree.find((n) => n.name === 'a')?.children?.find((n) => n.name === 'inner');
      expect(inner).toEqual({ name: 'inner', title: 'inner', slug: 'a/inner' });
      expect(inner?.children).toBeUndefined();
    });

    it('then parent directories with child articles are branches sorted before leaves', () => {
      // Arrange
      const paths = ['index.md', 'b/index.md', 'a/index.md', 'a/inner/index.md', 'a/deep/x/index.mdx'];

      // Act
      const tree = buildArticleTree(paths);

      // Assert
      expect(tree.map((n) => n.name)).toEqual(['a', 'b']);
      const a = tree[0];
      expect(a.slug).toBe('a');
      expect(a.children?.map((n) => n.name)).toEqual(['deep', 'inner']);
      expect(a.children?.[0].children?.[0]).toEqual({ name: 'x', title: 'x', slug: 'a/deep/x' });
    });

    it('then .meta/ directories and non-index flat files are omitted', () => {
      // Arrange
      const paths = [
        'index.md',
        '.meta/META.md',
        '.meta/records/20261221-note.md',
        'guide/index.md',
        'guide/.meta/META.md',
        'guide/.meta/records/20261221-rec.md',
        'guide/legacy-flat.md',
      ];

      // Act
      const tree = buildArticleTree(paths);

      // Assert
      expect(tree).toEqual([{ name: 'guide', title: 'guide', slug: 'guide' }]);
    });
  });

  describe('when listing and reading articles from disk', () => {
    it('then listArticleTree reads titles from directory index frontmatter and nests outside home', async () => {
      // Arrange
      const repo = await fs.mkdtemp(path.join(os.tmpdir(), 'repo-'));
      try {
        const wiki = path.join(repo, 'docs', 'wiki');
        await fs.mkdir(path.join(wiki, 'intro', '.meta'), { recursive: true });
        await fs.mkdir(path.join(wiki, 'guide', 'setup'), { recursive: true });
        await fs.writeFile(path.join(wiki, 'intro', 'index.md'), '---\ntitle: Intro\n---\n# hi');
        await fs.writeFile(path.join(wiki, 'intro', '.meta', 'META.md'), '# Sources');
        await fs.writeFile(path.join(wiki, 'guide', 'setup', 'index.mdx'), '---\ntitle: Setup\n---\n# s');
        await seedWiki('ext', wiki);

        // Act
        const tree = await listArticleTree('ext');

        // Assert
        expect(tree.find((n) => n.name === 'guide')?.children?.[0].title).toBe('Setup');
        expect(tree.find((n) => n.name === 'intro')?.title).toBe('Intro');
        expect(tree.find((n) => n.name === 'intro')?.children).toBeUndefined();
      } finally {
        await fs.rm(repo, { recursive: true, force: true });
      }
    });

    it('then listArticleTree throws WikiNotFoundError for an unknown wiki', async () => {
      // Arrange / Act / Assert
      await expect(listArticleTree('ghost')).rejects.toBeInstanceOf(WikiNotFoundError);
    });

    it('then readArticle resolves <slug>/index.md and root index.md cleanly', async () => {
      // Arrange
      const w = await seedWiki('notes');
      await fs.writeFile(path.join(w.path, 'index.md'), '---\ntitle: Home\n---\n# home');
      await fs.mkdir(path.join(w.path, 'hello'), { recursive: true });
      await fs.writeFile(path.join(w.path, 'hello', 'index.md'), '---\ntitle: Hi\ntags: [x, y]\n---\n# body\ntext');

      // Act
      const root = await readArticle('notes', '');
      const art = await readArticle('notes', 'hello');

      // Assert
      expect(root.title).toBe('Home');
      expect(art.title).toBe('Hi');
      expect(art.tags).toEqual(['x', 'y']);
      expect(art.body).toContain('body');
      expect(art.isIndex).toBe(true);
    });

    it('then a non-index flat <slug>.md file throws ArticleNotFoundError', async () => {
      // Arrange
      const w = await seedWiki('notes');
      await fs.writeFile(path.join(w.path, 'legacy.md'), '---\ntitle: Legacy\n---\n# legacy');

      // Act / Assert
      await expect(readArticle('notes', 'legacy')).rejects.toBeInstanceOf(ArticleNotFoundError);
    });

    it('then traversal, dot-prefixed segments, and missing articles reject', async () => {
      // Arrange
      await seedWiki('notes');

      // Act / Assert
      await expect(readArticle('notes', '../secret')).rejects.toBeInstanceOf(InvalidTargetError);
      await expect(readArticle('notes', '.meta')).rejects.toBeInstanceOf(InvalidTargetError);
      await expect(readArticle('notes', 'nope')).rejects.toBeInstanceOf(ArticleNotFoundError);
    });
  });
});
