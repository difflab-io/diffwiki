import { describe, it, expect } from 'vitest';
import { hitToResult } from '../../src/lib/search';
import type { QueryHit, WikiEntry } from 'diffwiki-core';

const wikis: WikiEntry[] = [
  {
    id: 'local:/home/u/.diffwiki/wikis/notes/repo:.',
    slug: 'notes',
    title: 'Notes',
    source: { kind: 'local' },
    path: '/home/u/.diffwiki/wikis/notes/repo',
    repoRoot: '/home/u/.diffwiki/wikis/notes/repo',
    subPath: '.',
    managed: true,
    writable: true,
    createdAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'local:/home/u/projects/myrepo:.wiki',
    slug: 'myrepo-wiki',
    title: 'My Repo Wiki',
    source: { kind: 'local' },
    path: '/home/u/projects/myrepo/.wiki',
    repoRoot: '/home/u/projects/myrepo',
    subPath: '.wiki',
    managed: false,
    writable: true,
    createdAt: '2026-01-01T00:00:00Z',
  },
];

describe('hitToResult', () => {
  it('maps a directory article index path under a known wiki to its clean route slug', () => {
    const hit: QueryHit = {
      wiki: 'notes',
      path: '/home/u/.diffwiki/wikis/notes/repo/guide/setup/index.mdx',
      title: 'Setting Up',
      tags: ['setup'],
    };
    expect(hitToResult(hit, wikis)).toEqual({
      wiki: 'notes',
      slug: 'guide/setup',
      title: 'Setting Up',
      snippet: undefined,
    });
  });

  it('maps a top-level article directory index.md and wiki root index.md cleanly', () => {
    const leafHit: QueryHit = {
      wiki: 'notes',
      path: '/home/u/.diffwiki/wikis/notes/repo/intro/index.md',
      title: 'Introduction',
      tags: [],
    };
    const rootHit: QueryHit = {
      wiki: 'notes',
      path: '/home/u/.diffwiki/wikis/notes/repo/index.md',
      title: 'Notes',
      tags: [],
    };
    expect(hitToResult(leafHit, wikis).slug).toBe('intro');
    expect(hitToResult(rootHit, wikis).slug).toBe('');
  });

  it('matches an in-repo wiki at an arbitrary path outside ~/.diffwiki', () => {
    const hit: QueryHit = {
      wiki: 'myrepo-wiki',
      path: '/home/u/projects/myrepo/.wiki/architecture/index.md',
      title: 'Architecture',
      tags: [],
    };
    const result = hitToResult(hit, wikis);
    expect(result.wiki).toBe('myrepo-wiki');
    expect(result.slug).toBe('architecture');
  });

  it('falls back to the parent directory name when an index hit path is not under any registered wiki', () => {
    const hit: QueryHit = {
      wiki: 'ghost',
      path: '/somewhere/completely/different/orphan/index.md',
      title: 'Orphan',
      tags: [],
    };
    expect(hitToResult(hit, wikis)).toEqual({
      wiki: 'ghost',
      slug: 'orphan',
      title: 'Orphan',
      snippet: undefined,
    });
  });

  it('forwards snippet when provided by a plugin', () => {
    const hit: QueryHit = {
      wiki: 'notes',
      path: '/home/u/.diffwiki/wikis/notes/repo/intro/index.md',
      title: 'Intro',
      tags: [],
      snippet: 'Welcome to diffwiki…',
    };
    expect(hitToResult(hit, wikis).snippet).toBe('Welcome to diffwiki…');
  });
});
