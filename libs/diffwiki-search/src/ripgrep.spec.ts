import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { WikiEntry } from 'diffwiki-core';
import { checkRipgrepHealth, fuzzyRank, resolveRgBinary, searchRipgrep } from './ripgrep';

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
  it('when fuzzyRank runs in-process, then ranks multi-word and fuzzy matches best-first without spawning fzf', () => {
    // Arrange
    const candidates = [
      '/tmp/w/intro.md:2:Quick intro only',
      '/tmp/w/other.md:7:A fox that is quick to jump',
      '/tmp/w/guide/setup.md:3:Quick brown fox setup',
    ].join('\n');

    // Act
    const ranked = fuzzyRank(candidates, 'quick fox');
    const lines = ranked.trim().split('\n');

    // Assert
    expect(lines).toHaveLength(2);
    expect(lines).toEqual(
      expect.arrayContaining([
        '/tmp/w/guide/setup.md:3:Quick brown fox setup',
        '/tmp/w/other.md:7:A fox that is quick to jump',
      ]),
    );
    expect(ranked).not.toContain('/tmp/w/intro.md');
  });

  it('when searching with built-in fzf ranking and a prefix, then fuzzy-ranks ripgrep candidates and filters by prefix', async () => {
    // Arrange
    const spawnFn = async () =>
      [
        '/tmp/w/intro/index.md:2:Quick intro',
        '/tmp/w/guide/other/index.md:4:A fox that jumps quickly',
        '/tmp/w/guide/setup/index.md:3:Quick brown fox setup',
        '/tmp/w/guide/setup/.meta/records/20261221-note.md:2:Quick brown fox meta',
      ].join('\n');
    const readFn = async (absPath: string) =>
      absPath.endsWith('setup/index.md') ? ['---', 'title: Setup Guide', '---', '# Setup'] : ['# Other Guide'];

    // Act
    const hits = await searchRipgrep('quick fox', [SAMPLE_WIKI], { prefix: 'guide' }, { spawnFn, readFn });

    // Assert
    expect(hits).toHaveLength(2);
    expect(hits[0]?.wiki).toBe('notes');
    expect(hits[0]?.score).toBe(1);
    expect(hits[1]?.score).toBe(0.5);
    expect(hits.map((h) => h.title)).toEqual(expect.arrayContaining(['Setup Guide', 'Other Guide']));
  });

  it('when the fuzzy ranker fails, then falls back to plain ripgrep ordering without scores', async () => {
    // Arrange
    const spawnFn = async () => '/tmp/w/intro/index.md:2:Hello diffwiki\n';
    const rankFn = () => {
      throw new Error('ranker failure');
    };
    const readFn = async () => ['# Intro Page'];

    // Act
    const hits = await searchRipgrep('diffwiki', [SAMPLE_WIKI], {}, { spawnFn, rankFn, readFn });

    // Assert
    expect(hits).toHaveLength(1);
    expect(hits[0]?.title).toBe('Intro Page');
    expect(hits[0]?.score).toBeUndefined();
  });

  describe('when resolving the bundled ripgrep binary', () => {
    it('then resolves the bundled @vscode/ripgrep executable on disk without relying on PATH', async () => {
      // Arrange & Act
      const binary = await resolveRgBinary();

      // Assert
      expect(binary).toBeTruthy();
      expect(existsSync(binary!)).toBe(true);
    });

    it('then returns null when the bundled binary is unavailable', async () => {
      // Arrange
      const deps = { loadBundledRg: async () => null };

      // Act
      const binary = await resolveRgBinary(deps);

      // Assert
      expect(binary).toBeNull();
    });
  });

  describe('when checking ripgrep health', () => {
    it('then reports bundled @vscode/ripgrep and built-in fzf fuzzy ranking', async () => {
      // Arrange & Act
      const diagnostics = await checkRipgrepHealth();

      // Assert
      expect(diagnostics).toEqual([
        { level: 'ok', message: 'search engine "ripgrep": rg ready (bundled @vscode/ripgrep)' },
        { level: 'ok', message: 'search engine "ripgrep": built-in fzf fuzzy ranking enabled' },
      ]);
    });

    it('then returns a warning diagnostic when the bundled rg binary is unavailable', async () => {
      // Arrange
      const resolveRg = { loadBundledRg: async () => null };

      // Act
      const diagnostics = await checkRipgrepHealth({ resolveRg });

      // Assert
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]?.level).toBe('warn');
    });
  });
});
