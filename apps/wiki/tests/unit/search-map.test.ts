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
  it('maps an absolute path under a known wiki to a relative, extension-less slug', () => {
    const hit: QueryHit = {
      wiki: 'notes',
      path: '/home/u/.diffwiki/wikis/notes/repo/guide/setup.mdx',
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

  it('strips a top-level .md extension', () => {
    const hit: QueryHit = {
      wiki: 'notes',
      path: '/home/u/.diffwiki/wikis/notes/repo/intro.md',
      title: 'Introduction',
      tags: [],
    };
    expect(hitToResult(hit, wikis).slug).toBe('intro');
  });

  it('matches an in-repo wiki at an arbitrary path outside ~/.diffwiki', () => {
    const hit: QueryHit = {
      wiki: 'myrepo-wiki',
      path: '/home/u/projects/myrepo/.wiki/architecture.md',
      title: 'Architecture',
      tags: [],
    };
    const result = hitToResult(hit, wikis);
    expect(result.wiki).toBe('myrepo-wiki');
    expect(result.slug).toBe('architecture');
  });

  it('falls back to basename when the hit path is not under any registered wiki', () => {
    const hit: QueryHit = {
      wiki: 'ghost',
      path: '/somewhere/completely/different/orphan.md',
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
      path: '/home/u/.diffwiki/wikis/notes/repo/intro.md',
      title: 'Intro',
      tags: [],
      snippet: 'Welcome to diffwiki…',
    };
    expect(hitToResult(hit, wikis).snippet).toBe('Welcome to diffwiki…');
  });
});
