import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createArticle,
  listAvailablePlugins,
  listSearchModes,
  loadSearchProvider,
  query,
  registerWiki,
  search,
  upsertPlugin,
  type WikiEntry,
} from '../src/index';

let home: string;
let scratch: string[];

const FIXTURES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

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
    createdAt: new Date().toISOString(),
  };
  await registerWiki(entry);
  return entry;
}

async function stageFixturePlugin(fixture: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'diffwiki-plugin-'));
  scratch.push(dir);
  const file = path.join(dir, fixture);
  await fs.copyFile(path.join(FIXTURES_DIR, fixture), file);
  return file;
}

async function registerStubPlugin(): Promise<void> {
  const file = await stageFixturePlugin('stub-plugin.mjs');
  await upsertPlugin({
    name: 'stub-plugin',
    kind: 'search',
    command: [process.execPath, file],
    capabilities: { searchTypes: ['stub'], wikiFilter: true, events: false },
    enabled: true,
    managed: false,
  });
}

async function registerThrowingPlugin(): Promise<void> {
  const file = await stageFixturePlugin('throwing-plugin.mjs');
  await upsertPlugin({
    name: 'boom-plugin',
    kind: 'search',
    command: [process.execPath, file],
    capabilities: { searchTypes: ['boom'], wikiFilter: true, events: false },
    enabled: true,
    managed: false,
  });
}

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'diffwiki-'));
  process.env.DIFFWIKI_HOME = home;
  scratch = [];
});

afterEach(async () => {
  delete process.env.DIFFWIKI_HOME;
  await fs.rm(home, { recursive: true, force: true });
  for (const dir of scratch) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('one-shot protocol client + loader', () => {
  it('describes and maps a hit to an absolute path', async () => {
    const entry = await seedWiki('notes');
    await registerStubPlugin();

    const provider = await loadSearchProvider('stub-plugin');
    expect(provider).not.toBeNull();
    expect(provider!.name).toBe('stub-plugin');
    expect(provider!.capabilities.searchTypes).toEqual(['stub']);
    const hits = await provider!.handleSearch('anything', [entry], {});
    expect(hits).toHaveLength(1);
    expect(hits[0].wiki).toBe('notes');
    expect(hits[0].title).toBe('Alpha');
    expect(hits[0].path).toBe(path.join(entry.path, 'a.md'));
  });

  it('lists native FIRST, then the plugin modes from cached capabilities', async () => {
    await registerStubPlugin();
    const modes = await listSearchModes();
    expect(modes[0]).toEqual({ plugin: 'native', type: 'basic', label: 'native · bm25' });
    expect(modes).toContainEqual({
      plugin: 'stub-plugin',
      type: 'stub',
      label: 'stub-plugin · stub',
    });
  });

  it('lists only native when no plugin is registered', async () => {
    const modes = await listSearchModes();
    expect(modes).toEqual([{ plugin: 'native', type: 'basic', label: 'native · bm25' }]);
  });
});

describe('search() surfaces engine outcome', () => {
  it('reports fellBackToNative + error when the engine throws', async () => {
    await seedWiki('notes');
    await createArticle({ target: 'notes:Kubernetes Guide', tags: [], body: '# k8s' });
    await registerThrowingPlugin();

    const outcome = await search('kubernetes', { engine: 'boom-plugin' });
    expect(outcome.engine).toBe('boom-plugin');
    expect(outcome.fellBackToNative).toBe(true);
    expect(outcome.error).toMatch(/engine exploded/);
    expect(outcome.hits.map((h) => h.title)).toEqual(['Kubernetes Guide']);
  });

  it('reports fellBackToNative:false with no error on engine success', async () => {
    const entry = await seedWiki('notes');
    await registerStubPlugin();

    const outcome = await search('anything', { engine: 'stub-plugin' });
    expect(outcome.engine).toBe('stub-plugin');
    expect(outcome.fellBackToNative).toBe(false);
    expect(outcome.error).toBeUndefined();
    expect(outcome.hits).toHaveLength(1);
    expect(outcome.hits[0].title).toBe('Alpha');
    expect(outcome.hits[0].path).toBe(path.join(entry.path, 'a.md'));
  });
});

describe('available plugins catalog', () => {
  it('lists the official plugins available to install', () => {
    const names = listAvailablePlugins().map((k) => k.name);
    expect(names).toContain('diffwiki-qmd');
    expect(names).toContain('diffwiki-ripgrep');
    for (const k of listAvailablePlugins()) {
      expect(k.kind).toBe('search');
      expect(k.spec.length).toBeGreaterThan(0);
      expect(k.description.length).toBeGreaterThan(0);
    }
  });
});

describe('native search (no plugin)', () => {
  it('matches by tag when the title and body do not contain the term', async () => {
    await seedWiki('notes');
    await createArticle({ target: 'notes:Grocery list', tags: ['kubernetes'], body: '# shopping' });
    const hits = await query('kubernetes');
    expect(hits.map((h) => h.title)).toEqual(['Grocery list']);
  });

  it('matches by wiki slug when the title and body do not contain the term', async () => {
    await seedWiki('devops');
    await createArticle({ target: 'devops:Random note', tags: ['misc'], body: '# nothing here' });
    const hits = await query('devops');
    expect(hits.map((h) => h.title)).toEqual(['Random note']);
  });

  it('does not fail the whole search on one article with malformed frontmatter', async () => {
    const entry = await seedWiki('router');
    await fs.writeFile(
      path.join(entry.path, 'auth-guards.md'),
      '---\ntitle: TanStack Router: Protecting Routes with Auth Guards\n---\n\n# body\n',
      'utf8',
    );
    await createArticle({ target: 'router:Clean note', tags: [], body: '# ok' });

    const all = await query('', { wiki: 'router' });
    expect(all.map((h) => h.title).sort()).toEqual([
      'Clean note',
      'TanStack Router: Protecting Routes with Auth Guards',
    ]);
    const byName = await query('auth', { wiki: 'router' });
    expect(byName.some((h) => h.path === path.join(entry.path, 'auth-guards.md'))).toBe(true);
  });

  it('searches a wiki whose path lives OUTSIDE ~/.diffwiki', async () => {
    const repo = await fs.mkdtemp(path.join(os.tmpdir(), 'diffwiki-repo-'));
    scratch.push(repo);
    const wikiDir = path.join(repo, 'docs', 'wiki');
    await fs.mkdir(wikiDir, { recursive: true });
    await fs.writeFile(
      path.join(wikiDir, 'external.md'),
      '---\ntitle: External Article\ntags: []\n---\n\n# body\n',
      'utf8',
    );
    await seedWiki('repo-wiki', wikiDir);

    const hits = await query('external');
    expect(hits).toHaveLength(1);
    expect(hits[0].title).toBe('External Article');
    expect(hits[0].path).toBe(path.join(wikiDir, 'external.md'));
  });

  it('ranks a title match above a body-only match (BM25)', async () => {
    await seedWiki('ranking');
    await createArticle({
      target: 'ranking:Kubernetes Setup Guide',
      tags: [],
      body: '# Setting up k8s\n\nGeneral instructions for deployment.',
    });
    await createArticle({
      target: 'ranking:Grocery List',
      tags: [],
      body: '# Shopping\n\nBuy some kubernetes stickers from the store.',
    });
    const hits = await query('kubernetes', { wiki: 'ranking' });
    expect(hits.length).toBe(2);
    expect(hits[0].title).toBe('Kubernetes Setup Guide');
    expect(hits[1].title).toBe('Grocery List');
    expect(typeof hits[0].score).toBe('number');
    expect(typeof hits[1].score).toBe('number');
    expect(hits[0].score!).toBeGreaterThan(hits[1].score!);
  });

  it('ranks a tag match above a body-only match (BM25)', async () => {
    await seedWiki('tagrank');
    await createArticle({ target: 'tagrank:Note A', tags: ['docker'], body: '# A\n\nSome random content.' });
    await createArticle({
      target: 'tagrank:Note B',
      tags: ['misc'],
      body: '# B\n\nThis article mentions docker in passing.',
    });
    const hits = await query('docker', { wiki: 'tagrank' });
    expect(hits.length).toBe(2);
    expect(hits[0].title).toBe('Note A');
    expect(hits[1].title).toBe('Note B');
  });

  it('empty query returns all articles without scores', async () => {
    await seedWiki('browseall');
    await createArticle({ target: 'browseall:First', tags: [], body: '# 1' });
    await createArticle({ target: 'browseall:Second', tags: [], body: '# 2' });
    const hits = await query('', { wiki: 'browseall' });
    expect(hits.length).toBe(2);
    expect(hits[0].score).toBeUndefined();
    expect(hits[1].score).toBeUndefined();
  });

  it('returns no results when no document matches the query term (BM25)', async () => {
    await seedWiki('nomatch');
    await createArticle({ target: 'nomatch:Hello World', tags: ['greeting'], body: '# Hi there' });
    const hits = await query('zzzznonexistent', { wiki: 'nomatch' });
    expect(hits).toHaveLength(0);
  });
});
