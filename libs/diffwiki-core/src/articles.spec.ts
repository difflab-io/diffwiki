import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addTags,
  createArticle,
  parseAddTarget,
  parsePathTarget,
  removeArticle,
  removeTags,
  resolveEditorCommand,
  resolveEditTarget,
  setTags,
  updateArticleBody,
} from './articles';
import { setConfigValue } from './config';
import { ArticleNotFoundError, InvalidTargetError, NoDefaultWikiError, WikiReadOnlyError } from './errors';
import { parseArticle } from './frontmatter';
import { registerWiki } from './store';
import type { WikiEntry } from './types';

// fixtures --------------------------------------------------------------------

let home: string;

beforeEach(async () => {
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'diffwiki-art-')));
  process.env.DIFFWIKI_HOME = home;
});

afterEach(async () => {
  delete process.env.DIFFWIKI_HOME;
  delete process.env.EDITOR;
  delete process.env.VISUAL;
  await fs.rm(home, { recursive: true, force: true });
});

// unit ------------------------------------------------------------------------

describe('given article target strings', () => {
  it('when parsing add targets, then wiki prefix is optional and empty titles are rejected', () => {
    // Act & Assert
    expect(parseAddTarget('notes:My Title')).toEqual({ wiki: 'notes', title: 'My Title' });
    expect(parseAddTarget('My Title')).toEqual({ title: 'My Title' });
    expect(() => parseAddTarget('notes:')).toThrow(InvalidTargetError);
  });

  it('when parsing path targets, then both wiki and path segments are required', () => {
    // Act & Assert
    expect(parsePathTarget('notes:a.md')).toEqual({ wiki: 'notes', file: 'a.md' });
    expect(() => parsePathTarget('a.md')).toThrow();
    expect(() => parsePathTarget(':title')).toThrow(InvalidTargetError);
  });
});

// integration -----------------------------------------------------------------

describe('given writable and read-only wikis for article CRUD', () => {
  it('when creating, updating, tagging, and removing an article, then directory layout and frontmatter update cleanly', async () => {
    // Arrange
    await seedWiki('notes');

    // Act
    const article = await createArticle({ target: 'notes:Hello World', tags: ['a', 'b'], body: '# Hi\n\nbody' });
    const createdDisk = parseArticle(await fs.readFile(article.path, 'utf8'));

    await updateArticleBody('notes:hello-world', '# Hi\n\nchanged');
    const updatedDisk = parseArticle(await fs.readFile(article.path, 'utf8'));

    await addTags('notes:hello-world', ['c']);
    await removeTags('notes:hello-world', ['a']);
    await setTags('notes:hello-world', ['x', 'y', 'x']);
    const taggedDisk = parseArticle(await fs.readFile(article.path, 'utf8'));

    const removed = await removeArticle('notes:hello-world');

    // Assert
    expect(article.path.endsWith(path.join('hello-world', 'index.md'))).toBe(true);
    expect(createdDisk.title).toBe('Hello World');
    expect(createdDisk.tags).toEqual(['a', 'b']);
    expect(updatedDisk.body).toContain('changed');
    expect(taggedDisk.tags).toEqual(['x', 'y']);
    expect(removed).toBe(article.path);
    await expect(removeArticle('notes:hello-world')).rejects.toBeInstanceOf(ArticleNotFoundError);
  });

  it('when attempting article mutations on a read-only wiki, then every operation rejects with WikiReadOnlyError', async () => {
    // Arrange
    const ro = await seedWiki('readonly', false);
    await fs.mkdir(path.join(ro.path, 'existing'), { recursive: true });
    await fs.writeFile(path.join(ro.path, 'existing', 'index.md'), '---\ntitle: Existing\n---\n# Existing\n', 'utf8');

    // Act & Assert
    await expect(createArticle({ target: 'readonly:Blocked', tags: [] })).rejects.toBeInstanceOf(WikiReadOnlyError);
    await expect(updateArticleBody('readonly:existing', 'nope')).rejects.toBeInstanceOf(WikiReadOnlyError);
    await expect(addTags('readonly:existing', ['x'])).rejects.toBeInstanceOf(WikiReadOnlyError);
    await expect(removeArticle('readonly:existing')).rejects.toBeInstanceOf(WikiReadOnlyError);
  });

  it('when creating or editing articles, then created/updated timestamps are never written to frontmatter', async () => {
    // Arrange
    await seedWiki('notes');
    const article = await createArticle({ target: 'notes:Timestamped', tags: ['a'], body: '# x' });

    // Act
    const rawCreated = await fs.readFile(article.path, 'utf8');
    await updateArticleBody('notes:timestamped', '# x\n\nedited');
    const rawUpdated = await fs.readFile(article.path, 'utf8');
    await addTags('notes:timestamped', ['b']);
    const rawTagged = await fs.readFile(article.path, 'utf8');

    // Assert
    for (const raw of [rawCreated, rawUpdated, rawTagged]) {
      expect(raw).not.toMatch(/^created:/m);
      expect(raw).not.toMatch(/^updated:/m);
    }
  });

  it('when looking up articles by display title, then resolution matches slugified creation paths', async () => {
    // Arrange
    await seedWiki('notes');
    const article = await createArticle({ target: 'notes:My Title', tags: [], body: '# x' });

    // Act
    await updateArticleBody('notes:My Title', '# x\n\nchanged');

    // Assert
    expect(article.path.endsWith(path.join('my-title', 'index.md'))).toBe(true);
    expect(parseArticle(await fs.readFile(article.path, 'utf8')).body).toContain('changed');
  });

  it('when creating or removing without a wiki prefix, then defaultWiki is used or NoDefaultWikiError is thrown', async () => {
    // Assert without defaultWiki
    await expect(createArticle({ target: 'Orphan', tags: [] })).rejects.toBeInstanceOf(NoDefaultWikiError);
    await seedWiki('notes');
    await createArticle({ target: 'notes:Orphan Note', tags: [] });
    await expect(removeArticle('orphan-note')).rejects.toBeInstanceOf(NoDefaultWikiError);

    // Arrange defaultWiki
    await setConfigValue('defaultWiki', 'notes');

    // Act
    const created = await createArticle({ target: 'Temporary Note', tags: ['a'] });
    const removed = await removeArticle('temporary-note');

    // Assert
    expect(created.wiki).toBe('notes');
    expect(removed).toBe(created.path);
    await expect(removeArticle('temporary-note')).rejects.toBeInstanceOf(ArticleNotFoundError);
  });

  it('when creating, updating, tagging, and removing nested folder targets, then leaf titles and nested paths resolve cleanly', async () => {
    // Arrange
    await seedWiki('personal');

    // Act
    const a = await createArticle({ target: 'personal/tanstack:Query Keys', tags: ['react'], body: '# Query Keys\n' });
    const b = await createArticle({ target: 'personal:nextjs/App Router', tags: ['react'], body: '# App Router\n' });
    await updateArticleBody('personal/tanstack:query-keys', '# Updated\n');
    await addTags('personal/tanstack:query-keys', ['tanstack']);
    const updated = parseArticle(await fs.readFile(a.path, 'utf8'));
    const removed = await removeArticle('personal/tanstack:query-keys');

    // Assert
    expect(a.wiki).toBe('personal');
    expect(a.title).toBe('Query Keys');
    expect(a.path.replace(/\\/g, '/')).toContain('/tanstack/query-keys/index.md');
    expect(b.wiki).toBe('personal');
    expect(b.title).toBe('App Router');
    expect(b.path.replace(/\\/g, '/')).toContain('/nextjs/app-router/index.md');
    expect(updated.body).toContain('Updated');
    expect(updated.tags).toEqual(['react', 'tanstack']);
    expect(removed).toBe(a.path);
  });
});

describe('given CLI editor target and command resolution', () => {
  it('when resolving edit targets, then wiki, article, read-only, unknown, and root fallback behave as expected', async () => {
    // Arrange
    const notes = await seedWiki('notes');
    await seedWiki('ro', false);
    await fs.mkdir(path.join(notes.path, 'hello'), { recursive: true });
    await fs.writeFile(path.join(notes.path, 'hello', 'index.md'), '---\ntitle: Hello\n---\n# Hello\n');

    // Act & Assert
    expect(await resolveEditTarget('notes', '/tmp')).toEqual({ path: notes.path, kind: 'wiki' });
    expect(await resolveEditTarget('notes:hello', '/tmp')).toEqual({
      path: path.join(notes.path, 'hello', 'index.md'),
      kind: 'article',
    });
    await expect(resolveEditTarget('ro', '/tmp')).rejects.toBeInstanceOf(WikiReadOnlyError);
    await expect(resolveEditTarget('ghost', '/tmp')).rejects.toThrow();
    expect(await resolveEditTarget(undefined, os.tmpdir())).toEqual({
      path: path.join(home, 'wikis'),
      kind: 'root',
    });
  });

  it('when resolving the editor command, then precedence follows flag > config > $VISUAL > $EDITOR', async () => {
    // Assert unset
    expect(await resolveEditorCommand()).toBeUndefined();

    // Act & Assert $EDITOR / $VISUAL
    process.env.EDITOR = 'vim';
    expect(await resolveEditorCommand()).toEqual(['vim']);
    process.env.VISUAL = 'nvim';
    expect(await resolveEditorCommand()).toEqual(['nvim']);

    // Act & Assert config & flag
    await setConfigValue('editor', 'hx');
    expect(await resolveEditorCommand()).toEqual(['hx']);
    expect(await resolveEditorCommand('code -w')).toEqual(['code', '-w']);
  });
});

// helpers ---------------------------------------------------------------------

async function seedWiki(slug: string, writable = true): Promise<WikiEntry> {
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
    writable,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  await registerWiki(entry);
  return entry;
}
