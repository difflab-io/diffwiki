import { describe, expect, it } from 'vitest';
import type { WikiEntry } from 'diffwiki-core';
import { checkRipgrepHealth, searchRipgrep } from './ripgrep';

const SAMPLE_WIKI: WikiEntry = {
  id: 'path:/tmp/w#.',
  slug: 'notes',
  source: { kind: 'local' },
  path: '/tmp/w',
  repoRoot: '/tmp/w',
  subPath: '.',
  managed: false,
  writable: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

describe('given the ripgrep search backend', () => {
  it('when fzf is available, then fuzzy-ranks ripgrep candidates and filters by prefix', async () => {
    // Arrange
    const spawnFn = async () =>
      ['/tmp/w/guide/setup.md:3:Quick brown fox setup', '/tmp/w/intro.md:2:Quick intro'].join('\n');
    const fzfFn = async () => '/tmp/w/guide/setup.md:3:Quick brown fox setup\n';
    const readFn = async () => ['---', 'title: Setup Guide', '---', '# Setup'];

    // Act
    const hits = await searchRipgrep('quick fox', [SAMPLE_WIKI], { prefix: 'guide' }, { spawnFn, fzfFn, readFn });

    // Assert
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      wiki: 'notes',
      title: 'Setup Guide',
      snippet: 'Quick brown fox setup',
      score: 1,
    });
  });

  it('when fzf fails, then falls back to plain ripgrep ordering', async () => {
    // Arrange
    const spawnFn = async () => '/tmp/w/intro.md:2:Hello diffwiki\n';
    const fzfFn = async () => {
      throw new Error('ENOENT');
    };
    const readFn = async () => ['# Intro Page'];

    // Act
    const hits = await searchRipgrep('diffwiki', [SAMPLE_WIKI], {}, { spawnFn, fzfFn, readFn });

    // Assert
    expect(hits).toHaveLength(1);
    expect(hits[0]?.title).toBe('Intro Page');
    expect(hits[0]?.score).toBeUndefined();
  });

  it('when checking health without rg, then returns an optional warning diagnostic', async () => {
    // Arrange
    const spawnFn = async () => {
      throw new Error('rg missing');
    };

    // Act
    const diagnostics = await checkRipgrepHealth({ spawnFn });

    // Assert
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.level).toBe('warn');
  });
});
