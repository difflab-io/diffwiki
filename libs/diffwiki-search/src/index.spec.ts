import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createArticle, registerWiki, WikiNotFoundError, type Audience, type WikiEntry } from 'diffwiki-core';
import {
  buildPublishableSearchIndex,
  checkSearchHealth,
  indexWikis,
  listSearchModes,
  normalizeEngineName,
  query,
  search,
} from './index';
import { newestMdMtime } from './qmd/engine';
import { rebuildStrippedMirror } from './qmd/stripped';

let home: string;

async function writeArticle(wikiDir: string, slug: string, content: string, ext = 'md'): Promise<string> {
  const dir = slug ? path.join(wikiDir, slug) : wikiDir;
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `index.${ext}`);
  await fs.writeFile(file, content, 'utf8');
  return file;
}

async function seedWiki(slug: string, audience?: Audience): Promise<WikiEntry> {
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
    ...(audience ? { audience } : {}),
    createdAt: new Date().toISOString(),
  };
  await registerWiki(entry);
  return entry;
}

describe('given diffwiki-search unified API', () => {
  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'dw-search-'));
    process.env.DIFFWIKI_HOME = home;
  });

  afterEach(async () => {
    delete process.env.DIFFWIKI_HOME;
    await fs.rm(home, { recursive: true, force: true });
  });

  it('when normalizing engine names, then maps legacy plugin names to built-in engines', () => {
    // Arrange & Act & Assert
    expect(normalizeEngineName('native')).toBe('native');
    expect(normalizeEngineName('diffwiki-ripgrep')).toBe('ripgrep');
    expect(normalizeEngineName('diffwiki-qmd:hybrid')).toBe('qmd');
    expect(normalizeEngineName('unknown-engine')).toBeUndefined();
  });

  it('when searching with an unknown engine, then falls back to native BM25 and reports error', async () => {
    // Arrange
    const kb = await seedWiki('kb');
    await writeArticle(kb.path, 'guide', '---\ntitle: Search Guide\ntags: [bm25]\n---\n\nRank tokens.');

    // Act
    const outcome = await search('rank tokens', { engine: 'nonexistent' });

    // Assert
    expect(outcome.fellBackToNative).toBe(true);
    expect(outcome.error).toContain('unknown search engine');
    expect(outcome.hits).toHaveLength(1);
    expect(outcome.hits[0]?.title).toBe('Search Guide');
  });

  it('when searching across public and system wikis, then hides system wikis unless showSystem is true', async () => {
    // Arrange
    const kb = await seedWiki('kb');
    const sys = await seedWiki('transcripts', 'system');
    await writeArticle(kb.path, 'a', '# Public\n\nneedle');
    await writeArticle(sys.path, 'b', '# Secret\n\nneedle');

    // Act
    const defaultOutcome = await search('needle', { engine: 'native' });
    const systemOutcome = await search('needle', { engine: 'native', showSystem: true });

    // Assert
    expect(defaultOutcome.hits.map((h) => h.wiki)).toEqual(['kb']);
    expect(systemOutcome.hits.map((h) => h.wiki)).toEqual(expect.arrayContaining(['kb', 'transcripts']));
  });

  it('when building a publishable search index in static mode, then excludes private, draft, and system docs', async () => {
    // Arrange
    const kb = await seedWiki('kb');
    const sys = await seedWiki('sys', 'system');
    await writeArticle(kb.path, 'pub', '---\ntitle: Public Doc\ntags: [pub]\n---\n\nvisible body');
    await writeArticle(kb.path, 'priv', '---\ntitle: Private Doc\naudience: private\n---\n\nhidden');
    await writeArticle(kb.path, 'draft', '---\ntitle: Draft Doc\nstatus: draft\n---\n\nhidden');
    await writeArticle(sys.path, 's', '---\ntitle: System Doc\n---\n\nhidden');

    // Act
    const index = await buildPublishableSearchIndex({ staticMode: true });

    // Assert
    expect(index.map((d) => `${d.wiki}/${d.slug}`)).toEqual(['kb/pub']);
  });

  it('when listing modes and checking search health, then always includes native BM25 first', async () => {
    // Arrange & Act
    const modes = await listSearchModes();
    const health = await checkSearchHealth();

    // Assert
    expect(modes[0]).toEqual({ engine: 'native', type: 'basic', label: 'native · bm25', available: true });
    expect(health[0]).toEqual({ level: 'ok', message: 'search engine "native": built-in BM25 ready' });
  });

  it('when querying with wiki and prefix filters or unknown wiki, then scopes results and rejects missing wikis', async () => {
    // Arrange
    await seedWiki('personal');
    await seedWiki('other');
    await createArticle({ target: 'personal/svelte:Runes Guide', tags: ['svelte'], body: '# Runes\n' });
    await createArticle({ target: 'personal/ts:Type Narrowing', tags: ['typescript'], body: '# Narrowing\n' });
    await createArticle({ target: 'other/svelte:Svelte Note', tags: ['svelte'], body: '# Other\n' });

    // Act
    const byPrefix = await query('', { wiki: 'personal', prefix: 'svelte' });
    const all = await query('');

    // Assert
    expect(byPrefix.map((h) => h.title)).toEqual(['Runes Guide']);
    expect(all).toHaveLength(3);
    await expect(query('anything', { wiki: 'ghost' })).rejects.toBeInstanceOf(WikiNotFoundError);
  });

  it('when indexing with a provider that has no index hook, then skips with a reason', async () => {
    // Arrange & Act
    const nativeOutcome = await indexWikis({ engine: 'native' });
    const rgOutcome = await indexWikis({ engine: 'ripgrep' });

    // Assert
    expect(nativeOutcome).toEqual({
      engine: 'native',
      indexed: 0,
      skippedReason: 'search engine "native" does not require an index',
    });
    expect(rgOutcome).toEqual({
      engine: 'ripgrep',
      indexed: 0,
      skippedReason: 'search engine "ripgrep" does not require an index',
    });
  });

  describe('when articles have colocated .meta directories', () => {
    it('then native, ripgrep, and qmd mirror pipelines all exclude .meta records and index only article index files', async () => {
      // Arrange
      const kb = await seedWiki('kb');
      await writeArticle(kb.path, 'guide', '---\ntitle: Guide Article\n---\n\nARTICLETOKEN777 content.');
      await fs.mkdir(path.join(kb.path, 'guide', '.meta', 'records'), { recursive: true });
      await fs.writeFile(
        path.join(kb.path, 'guide', '.meta', 'records', '20261221-note.md'),
        '# Meta Record\n\nMETASENTINEL999 secret metadata\n',
        'utf8',
      );
      await fs.writeFile(
        path.join(kb.path, 'guide', '.meta', 'META.md'),
        '# Guide Meta\n\nMETASENTINEL999 manifest\n',
        'utf8',
      );
      await fs.mkdir(path.join(kb.path, '.meta', 'records'), { recursive: true });
      await fs.writeFile(
        path.join(kb.path, '.meta', 'records', '20261221-wiki.md'),
        '# Wiki Meta\n\nMETASENTINEL999 wiki-level metadata\n',
        'utf8',
      );
      const qmdMirror = path.join(home, 'qmd-mirror');

      // Act
      const nativeSentinel = await search('METASENTINEL999', { engine: 'native' });
      const nativeArticle = await search('ARTICLETOKEN777', { engine: 'native' });
      const rgSentinel = await search('METASENTINEL999', { engine: 'ripgrep' });
      const rgArticle = await search('ARTICLETOKEN777', { engine: 'ripgrep' });
      const mirrored = await rebuildStrippedMirror(kb.path, qmdMirror);
      const mtimeBeforeMetaTouch = await newestMdMtime([kb.path]);
      const future = new Date(Date.now() + 60_000);
      await fs.utimes(path.join(kb.path, 'guide', '.meta', 'records', '20261221-note.md'), future, future);
      await fs.utimes(path.join(kb.path, '.meta', 'records', '20261221-wiki.md'), future, future);
      const mtimeAfterMetaTouch = await newestMdMtime([kb.path]);

      // Assert
      expect(nativeSentinel.hits).toHaveLength(0);
      expect(nativeArticle.hits.map((h) => h.title)).toEqual(['Guide Article']);
      expect(rgSentinel.hits).toHaveLength(0);
      expect(rgArticle.hits.map((h) => h.title)).toEqual(['Guide Article']);
      expect(mirrored.map((entry) => entry.relPath.replace(/\\/g, '/'))).toEqual(['guide/index.md']);
      expect(mtimeBeforeMetaTouch).toBeGreaterThan(0);
      expect(mtimeAfterMetaTouch).toBe(mtimeBeforeMetaTouch);
    });
  });
});
