import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addTags,
  ArticleNotFoundError,
  createArticle,
  doctor,
  findWiki,
  getConfigValue,
  initWiki,
  InvalidTargetError,
  listWikis,
  NoDefaultWikiError,
  parseAddTarget,
  parsePathTarget,
  query,
  readProjectConfig,
  registerWiki,
  removeArticle,
  removeTags,
  removeWiki,
  setConfigValue,
  setTags,
  slugify,
  updateArticleBody,
  WikiNotFoundError,
  WikiReadOnlyError,
  type WikiEntry,
} from '../src/index';
import { parseArticle } from '../src/frontmatter';

let home: string;

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'diffwiki-'));
  process.env.DIFFWIKI_HOME = home;
});

afterEach(async () => {
  delete process.env.DIFFWIKI_HOME;
  await fs.rm(home, { recursive: true, force: true });
});

async function seedWiki(slug: string, opts?: { writable?: boolean; managed?: boolean }): Promise<WikiEntry> {
  const dir = path.join(home, 'wikis', slug, 'repo');
  await fs.mkdir(dir, { recursive: true });
  const entry: WikiEntry = {
    id: `path:${dir}#.`,
    slug,
    source: { kind: 'local' },
    path: dir,
    repoRoot: dir,
    subPath: '.',
    managed: opts?.managed ?? true,
    writable: opts?.writable ?? true,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  await registerWiki(entry);
  return entry;
}

describe('slugify', () => {
  it('slugs headings and titles', () => {
    expect(slugify('# Hello, World!')).toBe('hello-world');
    expect(slugify('   ')).toBe('untitled');
  });
});

describe('target parsing', () => {
  it('parses add targets with optional wiki', () => {
    expect(parseAddTarget('notes:My Title')).toEqual({ wiki: 'notes', title: 'My Title' });
    expect(parseAddTarget('My Title')).toEqual({ title: 'My Title' });
  });
  it('requires both parts for path targets', () => {
    expect(parsePathTarget('notes:a.md')).toEqual({ wiki: 'notes', file: 'a.md' });
    expect(() => parsePathTarget('a.md')).toThrow();
  });
  it('rejects an empty title on add targets', () => {
    expect(() => parseAddTarget('notes:')).toThrow(InvalidTargetError);
  });
  it('rejects an empty wiki on path targets', () => {
    expect(() => parsePathTarget(':title')).toThrow(InvalidTargetError);
  });
});

describe('wikis & articles', () => {
  it('creates, updates, tags, and removes an article', async () => {
    await seedWiki('notes');
    const article = await createArticle({ target: 'notes:Hello World', tags: ['a', 'b'], body: '# Hi\n\nbody' });
    expect(article.path.endsWith('hello-world.md')).toBe(true);

    const onDisk = parseArticle(await fs.readFile(article.path, 'utf8'));
    expect(onDisk.title).toBe('Hello World');
    expect(onDisk.tags).toEqual(['a', 'b']);

    await updateArticleBody('notes:hello-world', '# Hi\n\nchanged');
    expect(parseArticle(await fs.readFile(article.path, 'utf8')).body).toContain('changed');

    await addTags('notes:hello-world', ['c']);
    await removeTags('notes:hello-world', ['a']);
    await setTags('notes:hello-world', ['x', 'y', 'x']);
    expect(parseArticle(await fs.readFile(article.path, 'utf8')).tags).toEqual(['x', 'y']);

    const removed = await removeArticle('notes:hello-world');
    expect(removed).toBe(article.path);
    await expect(removeArticle('notes:hello-world')).rejects.toBeInstanceOf(ArticleNotFoundError);
  });

  it('rejects article mutations on read-only wikis with WikiReadOnlyError', async () => {
    const ro = await seedWiki('readonly', { writable: false });
    await fs.writeFile(path.join(ro.path, 'existing.md'), '---\ntitle: Existing\n---\n# Existing\n', 'utf8');
    await expect(createArticle({ target: 'readonly:Blocked', tags: [] })).rejects.toBeInstanceOf(WikiReadOnlyError);
    await expect(updateArticleBody('readonly:existing', 'nope')).rejects.toBeInstanceOf(WikiReadOnlyError);
    await expect(addTags('readonly:existing', ['x'])).rejects.toBeInstanceOf(WikiReadOnlyError);
    await expect(removeArticle('readonly:existing')).rejects.toBeInstanceOf(WikiReadOnlyError);
  });

  it('never writes created/updated frontmatter on create, body, or tag edits', async () => {
    await seedWiki('notes');
    const article = await createArticle({ target: 'notes:Timestamped', tags: ['a'], body: '# x' });
    const noTimestamps = async () => {
      const raw = await fs.readFile(article.path, 'utf8');
      expect(raw).not.toMatch(/^created:/m);
      expect(raw).not.toMatch(/^updated:/m);
    };
    await noTimestamps();

    await updateArticleBody('notes:timestamped', '# x\n\nedited');
    await noTimestamps();

    await addTags('notes:timestamped', ['b']);
    await noTimestamps();
  });

  it('resolves title-based lookups the same way add slugifies them', async () => {
    await seedWiki('notes');
    const article = await createArticle({ target: 'notes:My Title', tags: [], body: '# x' });
    expect(article.path.endsWith('my-title.md')).toBe(true);

    await updateArticleBody('notes:My Title', '# x\n\nchanged');
    expect(parseArticle(await fs.readFile(article.path, 'utf8')).body).toContain('changed');
  });

  it('uses the default wiki when none is given', async () => {
    await seedWiki('notes');
    await setConfigValue('defaultWiki', 'notes');
    const article = await createArticle({ target: 'Just a title', tags: [] });
    expect(article.wiki).toBe('notes');
  });

  it('errors without a default wiki', async () => {
    await expect(createArticle({ target: 'Orphan', tags: [] })).rejects.toBeInstanceOf(NoDefaultWikiError);
  });

  it('removes an article from the default wiki when no wiki prefix is given', async () => {
    await seedWiki('notes');
    await setConfigValue('defaultWiki', 'notes');
    const article = await createArticle({ target: 'Temporary Note', tags: ['a'] });

    const removed = await removeArticle('temporary-note');

    expect(removed).toBe(article.path);
    await expect(removeArticle('temporary-note')).rejects.toBeInstanceOf(ArticleNotFoundError);
  });

  it('rejects removing without a wiki prefix when defaultWiki is unset', async () => {
    await seedWiki('notes');
    await createArticle({ target: 'notes:Orphan Note', tags: [] });

    await expect(removeArticle('orphan-note')).rejects.toBeInstanceOf(NoDefaultWikiError);
  });

  it('resolves nested wiki folder paths and writes the leaf title to frontmatter', async () => {
    await seedWiki('personal');

    const a = await createArticle({ target: 'personal/tanstack:Query Keys', tags: ['react'], body: '# Query Keys\n' });
    const b = await createArticle({ target: 'personal:nextjs/App Router', tags: ['react'], body: '# App Router\n' });

    expect(a.wiki).toBe('personal');
    expect(a.title).toBe('Query Keys');
    expect(a.path.replace(/\\/g, '/')).toContain('/tanstack/query-keys.md');
    expect(parseArticle(await fs.readFile(a.path, 'utf8')).title).toBe('Query Keys');
    expect(b.wiki).toBe('personal');
    expect(b.title).toBe('App Router');
    expect(b.path.replace(/\\/g, '/')).toContain('/nextjs/app-router.md');
  });

  it('updates, tags, and removes nested wiki targets via wiki/sub:slug', async () => {
    await seedWiki('personal');
    const created = await createArticle({ target: 'personal/tanstack:Query Keys', tags: ['react'] });

    await updateArticleBody('personal/tanstack:query-keys', '# Updated\n');
    await addTags('personal/tanstack:query-keys', ['tanstack']);
    const updated = parseArticle(await fs.readFile(created.path, 'utf8'));
    const removed = await removeArticle('personal/tanstack:query-keys');

    expect(updated.body).toContain('Updated');
    expect(updated.tags).toEqual(['react', 'tanstack']);
    expect(removed).toBe(created.path);
  });
});

describe('query (native BM25 + wiki and prefix filters)', () => {
  it('matches on title, tags, and filters by wiki and path prefix', async () => {
    await seedWiki('personal');
    await seedWiki('other');
    await createArticle({ target: 'personal/svelte:Runes Guide', tags: ['svelte'], body: '# Runes\n' });
    await createArticle({ target: 'personal/ts:Type Narrowing', tags: ['typescript'], body: '# Narrowing\n' });
    await createArticle({ target: 'other/svelte:Svelte Note', tags: ['svelte'], body: '# Other\n' });

    const byPrefix = await query('', { wiki: 'personal', prefix: 'svelte' });
    expect(byPrefix.map((h) => h.title)).toEqual(['Runes Guide']);
    expect(byPrefix.every((h) => h.wiki === 'personal')).toBe(true);

    const all = await query('');
    expect(all).toHaveLength(3);
  });

  it('errors on an unregistered explicit wiki instead of returning nothing', async () => {
    await expect(query('anything', { wiki: 'ghost' })).rejects.toBeInstanceOf(WikiNotFoundError);
  });
});

describe('config validation', () => {
  it('rejects a defaultWiki that is not registered', async () => {
    await expect(setConfigValue('defaultWiki', 'ghost')).rejects.toBeInstanceOf(WikiNotFoundError);
  });
  it('accepts a defaultWiki that exists', async () => {
    await seedWiki('notes');
    await expect(setConfigValue('defaultWiki', 'notes')).resolves.toBeUndefined();
  });
});

describe('initWiki & doctor', () => {
  it('initializes a local wiki, writes single-path diffwiki.yaml, and registers it', async () => {
    const repo = await fs.mkdtemp(path.join(os.tmpdir(), 'repo-'));
    try {
      const entry = await initWiki({ cwd: repo, slug: 'my-wiki', wikiPath: 'docs/wiki', title: 'My Wiki' });
      expect(entry.managed).toBe(false);
      const realRepo = await fs.realpath(repo);
      expect(entry.path).toBe(path.join(realRepo, 'docs/wiki'));
      const cfg = await readProjectConfig(repo);
      expect(cfg).toEqual({ title: 'My Wiki', path: 'docs/wiki' });

      const diagnostics = await doctor();
      expect(diagnostics.some((d) => d.message.includes('my-wiki'))).toBe(true);
    } finally {
      await fs.rm(repo, { recursive: true, force: true });
    }
  });
});

describe('removeWiki', () => {
  it('unregisters without deleting files on disk by default and clears defaultWiki', async () => {
    const entry = await seedWiki('notes');
    await createArticle({ target: 'notes:Hello', tags: [], body: '# Hi' });
    await setConfigValue('defaultWiki', 'notes');

    const removed = await removeWiki('notes');

    expect(removed.slug).toBe('notes');
    await expect(fs.access(entry.path)).resolves.toBeUndefined();
    expect(await findWiki('notes')).toBeUndefined();
    expect(await listWikis()).toHaveLength(0);
    expect(await getConfigValue('defaultWiki')).toBeUndefined();
  });

  it('throws when the wiki does not exist', async () => {
    await expect(removeWiki('missing')).rejects.toBeInstanceOf(WikiNotFoundError);
  });
});
