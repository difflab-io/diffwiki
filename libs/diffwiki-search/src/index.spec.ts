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

let home: string;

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
    await fs.writeFile(
      path.join(kb.path, 'guide.md'),
      '---\ntitle: Search Guide\ntags: [bm25]\n---\n\nRank tokens.',
      'utf8',
    );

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
    await fs.writeFile(path.join(kb.path, 'a.md'), '# Public\n\nneedle', 'utf8');
    await fs.writeFile(path.join(sys.path, 'b.md'), '# Secret\n\nneedle', 'utf8');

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
    await fs.writeFile(
      path.join(kb.path, 'pub.md'),
      '---\ntitle: Public Doc\ntags: [pub]\n---\n\nvisible body',
      'utf8',
    );
    await fs.writeFile(
      path.join(kb.path, 'priv.md'),
      '---\ntitle: Private Doc\naudience: private\n---\n\nhidden',
      'utf8',
    );
    await fs.writeFile(path.join(kb.path, 'draft.md'), '---\ntitle: Draft Doc\nstatus: draft\n---\n\nhidden', 'utf8');
    await fs.writeFile(path.join(sys.path, 's.md'), '---\ntitle: System Doc\n---\n\nhidden', 'utf8');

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
});
