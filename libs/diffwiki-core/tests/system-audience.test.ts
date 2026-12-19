import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerWiki } from '../src/registry';
import { buildWikis } from '../src/site';

vi.mock('../src/plugins/host', () => ({ loadSearchProvider: vi.fn() }));
import { loadSearchProvider } from '../src/plugins/host';
import { search } from '../src/query';
import type { Audience, SearchProvider, WikiEntry } from '../src/types';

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

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'dw-home-'));
  process.env.DIFFWIKI_HOME = home;
});
afterEach(async () => {
  delete process.env.DIFFWIKI_HOME;
  vi.clearAllMocks();
  await fs.rm(home, { recursive: true, force: true });
});

describe('buildWikis + system audience', () => {
  it('hides system wikis by default, shows them with showSystem', async () => {
    await seedWiki('kb');
    await seedWiki('transcripts', 'system');
    const hidden = await buildWikis();
    expect(hidden.map((w) => w.slug)).toContain('kb');
    expect(hidden.map((w) => w.slug)).not.toContain('transcripts');
    const shown = await buildWikis({ showSystem: true });
    expect(shown.map((w) => w.slug)).toContain('transcripts');
  });
});

describe('search + system audience', () => {
  function stubProvider(): void {
    const provider = {
      name: 'stub',
      capabilities: { searchTypes: ['keyword'], wikiFilter: true, events: false },
      handleSearch: async () => [
        { wiki: 'kb', path: path.join(home, 'wikis', 'kb', 'repo', 'a.md'), title: 'KB', tags: [] },
        { wiki: 'transcripts', path: 'broken/relative/path.md', title: 'Worked on', tags: [] },
      ],
      reindex: async () => 0,
      emitEvent: async () => {},
      health: async () => ({ ready: true, diagnostics: [] }),
    };
    vi.mocked(loadSearchProvider).mockResolvedValue(provider as unknown as SearchProvider);
  }

  it('drops hits from system wikis that a plugin returns despite exclusion', async () => {
    const kb = await seedWiki('kb');
    await seedWiki('transcripts', 'system');
    await fs.writeFile(path.join(kb.path, 'a.md'), '---\ntitle: A\n---\n\nbody', 'utf8');
    stubProvider();

    const outcome = await search('anything', { engine: 'stub' });
    expect(outcome.hits.map((h) => h.wiki)).toContain('kb');
    expect(outcome.hits.map((h) => h.wiki)).not.toContain('transcripts');
  });

  it('includes system-wiki hits when showSystem is set', async () => {
    const kb = await seedWiki('kb');
    await seedWiki('transcripts', 'system');
    await fs.writeFile(path.join(kb.path, 'a.md'), '---\ntitle: A\n---\n\nbody', 'utf8');
    stubProvider();

    const outcome = await search('anything', { engine: 'stub', showSystem: true });
    expect(outcome.hits.map((h) => h.wiki)).toContain('transcripts');
  });
});
