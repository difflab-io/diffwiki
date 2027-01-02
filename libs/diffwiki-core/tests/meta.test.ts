import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  colocatedMetaDir,
  createArticle,
  createMetaRecord,
  ensureArticleMeta,
  initMeta,
  registerWiki,
  reindexMeta,
  removeArticle,
  updateArticleBody,
  type WikiEntry,
} from '../src/index';

// fixtures --------------------------------------------------------------------

let home: string;
let outside: string;

beforeEach(async () => {
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-meta-')));
  outside = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-source-')));
  process.env.DIFFWIKI_HOME = home;
});

afterEach(async () => {
  delete process.env.DIFFWIKI_HOME;
  await Promise.all([fs.rm(home, { recursive: true, force: true }), fs.rm(outside, { recursive: true, force: true })]);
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
    createdAt: 'now',
  };
  await registerWiki(entry);
  return entry;
}

// integration -----------------------------------------------------------------

describe('given colocated .meta/ roots', () => {
  it('when initMeta runs on a wiki outside home, then colocated .meta/META.md manifests are created for every article directory', async () => {
    // Arrange
    await fs.mkdir(path.join(outside, 'guide', 'a'), { recursive: true });
    for (const file of ['index.md', 'guide/index.md', 'guide/a/index.mdx']) {
      await fs.writeFile(path.join(outside, file), '---\naudience: system\nstatus: draft\n---\nraw article');
    }
    const entry = await seedWiki('repo', outside);

    // Act
    const result = await initMeta([entry]);

    // Assert
    expect(result.errors).toEqual([]);
    const manifest = await fs.readFile(path.join(colocatedMetaDir(outside, 'guide/a'), 'META.md'), 'utf8');
    expect(manifest).toContain('No page source history captured');
    expect(manifest).not.toContain('raw article');
    expect(await fs.readFile(path.join(colocatedMetaDir(outside), 'META.md'), 'utf8')).toContain(
      'guide/a/.meta/META.md',
    );
  });

  it('when initMeta is repeated, then existing manifests and human notes stay unchanged', async () => {
    // Arrange
    const entry = await seedWiki('notes');
    await createArticle({ target: 'notes:Page', tags: [] });
    const manifest = path.join(colocatedMetaDir(entry.path, 'page'), 'META.md');
    await fs.appendFile(manifest, '\nHuman note.\n');
    const original = await fs.readFile(manifest, 'utf8');

    // Act
    const result = await initMeta([entry]);

    // Assert
    expect(result.created).toEqual([]);
    expect(result.kept).toContain(manifest);
    expect(await fs.readFile(manifest, 'utf8')).toBe(original);
  });

  it('when an article is updated or removed, then colocated records stay preserved and reindexable', async () => {
    // Arrange
    const entry = await seedWiki('notes');
    await createArticle({ target: 'notes:Setup', tags: [], body: 'before' });
    const body = '\n## Summary\n\nSetup note.\n\n## Context\n\n    exact indentation\n';
    const record = await createMetaRecord(entry, 'setup/index.md', 'session-learning', body, {
      title: 'Initial Setup',
    });
    const localRecord = await createMetaRecord(entry, 'setup/index.md', 'session-summary', body, { title: 'Raw Log' });
    const original = await fs.readFile(record.path, 'utf8');

    // Act
    await updateArticleBody('notes:setup', 'after');
    await removeArticle('notes:setup');
    const indexed = await reindexMeta('notes');

    // Assert
    expect(original.endsWith(body)).toBe(true);
    expect(path.basename(record.path)).toMatch(/^\d{8}-initial-setup\.md$/);
    expect(record.path).toContain(path.join('setup', '.meta', 'records'));
    expect(localRecord.path).toContain(path.join('setup', '.meta', 'local', 'records'));
    expect(await fs.readFile(record.path, 'utf8')).toBe(original);
    expect(indexed.errors).toEqual([]);
    const trackedMeta = await fs.readFile(path.join(colocatedMetaDir(entry.path, 'setup'), 'META.md'), 'utf8');
    const localMeta = await fs.readFile(path.join(colocatedMetaDir(entry.path, 'setup'), 'local', 'META.md'), 'utf8');
    expect(trackedMeta).toContain(record.id);
    expect(trackedMeta).not.toContain(localRecord.id);
    expect(localMeta).toContain(localRecord.id);
  });

  it('when a record has a malformed header, then reindexMeta reports a warning', async () => {
    // Arrange
    const entry = await seedWiki('notes');
    const record = await createMetaRecord(entry, undefined, 'session-summary', 'original');
    await fs.writeFile(record.path, 'not a record header');

    // Act
    const result = await reindexMeta('notes');

    // Assert
    expect(result.warnings[0]).toContain('missing record header');
  });

  it('when a wiki root is unreadable, then initMeta reports an error instead of treating it as empty', async () => {
    // Arrange
    const entry = { slug: 'missing', path: path.join(outside, 'absent') };

    // Act
    const result = await initMeta([entry]);

    // Assert
    expect(result.errors[0]).toContain('ENOENT');
  });

  it.each([
    ['../escape/index.md', 'traversal'],
    ['/escape/index.md', 'relative'],
  ])('when ensuring metadata for invalid path %s, then it rejects', async (file, message) => {
    // Arrange
    const entry = await seedWiki('notes');

    // Act
    const result = await ensureArticleMeta(entry, file).catch((error: Error) => error);

    // Assert
    expect(result).toMatchObject({ message: expect.stringContaining(message) });
  });

  it('when a symlink appears inside .meta/, then it rejects with DiffwikiError before writing outside the wiki', async () => {
    // Arrange
    const entry = await seedWiki('notes');
    await fs.mkdir(path.join(entry.path, 'linked'), { recursive: true });
    await fs.symlink(outside, path.join(entry.path, 'linked', '.meta'));

    // Act
    const result = await ensureArticleMeta(entry, 'linked/index.md').catch((error: Error) => error);

    // Assert
    expect(result).toMatchObject({ message: expect.stringContaining('symlink') });
    await expect(fs.access(path.join(outside, 'META.md'))).rejects.toThrow();
  });

  it('when an article symlink escapes the source wiki, then createMetaRecord rejects it', async () => {
    // Arrange
    const entry = await seedWiki('notes');
    await fs.mkdir(path.join(entry.path, 'escaped'), { recursive: true });
    await fs.writeFile(path.join(outside, 'index.md'), 'external');
    await fs.symlink(path.join(outside, 'index.md'), path.join(entry.path, 'escaped', 'index.md'));

    // Act
    const result = await createMetaRecord(entry, 'escaped/index.md', 'session-summary', 'raw').catch(
      (error: Error) => error,
    );

    // Assert
    expect(result).toMatchObject({ message: expect.stringContaining('symlink') });
  });

  it('when metadata setup fails on createArticle, then the saved article content stays on disk and initMeta repairs after conflict removal', async () => {
    // Arrange
    const entry = await seedWiki('notes');
    await fs.mkdir(path.join(entry.path, 'blocked', 'page'), { recursive: true });
    await fs.writeFile(path.join(entry.path, 'blocked', 'page', '.meta'), 'a path conflict');

    // Act
    const failed = await createArticle({ target: 'notes:Blocked/Page', tags: [], body: 'saved content' }).catch(
      (error: Error) => error,
    );
    await fs.rm(path.join(entry.path, 'blocked', 'page', '.meta'));
    const repaired = await initMeta([entry]);

    // Assert
    expect(failed).toMatchObject({ message: expect.stringContaining('Article saved at') });
    expect(await fs.readFile(path.join(entry.path, 'blocked', 'page', 'index.md'), 'utf8')).toContain('saved content');
    expect(repaired.errors).toEqual([]);
    expect(await fs.readFile(path.join(colocatedMetaDir(entry.path, 'blocked/page'), 'META.md'), 'utf8')).toContain(
      'No page source',
    );
  });

  it('when index refresh fails during createMetaRecord, then the record stays on disk and reindexMeta repairs it', async () => {
    // Arrange
    const entry = await seedWiki('notes');
    await fs.mkdir(colocatedMetaDir(entry.path), { recursive: true });
    const index = path.join(colocatedMetaDir(entry.path), 'META.md');
    await fs.writeFile(index, '# Sources\n<!-- diffwiki:meta:start -->\n');

    // Act
    const failed = await createMetaRecord(entry, undefined, 'session-learning', '\nOriginal bytes.\n').catch(
      (error: Error) => error,
    );
    const records = path.join(colocatedMetaDir(entry.path), 'records');
    const record = path.join(records, (await fs.readdir(records))[0]);
    const raw = await fs.readFile(record, 'utf8');
    await fs.writeFile(index, '# Sources\nUser note.\n');
    const repaired = await reindexMeta('notes');

    // Assert
    expect(failed).toMatchObject({ message: expect.stringContaining('Record saved at') });
    expect(raw).toContain('\nOriginal bytes.\n');
    expect(repaired.errors).toEqual([]);
    expect(await fs.readFile(record, 'utf8')).toBe(raw);
    expect(await fs.readFile(index, 'utf8')).toContain(path.basename(record, '.md'));
    expect(await fs.readFile(index, 'utf8')).toContain('User note.');
  });
});
