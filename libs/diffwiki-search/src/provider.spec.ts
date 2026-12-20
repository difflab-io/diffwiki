import { describe, expect, it } from 'vitest';
import type { WikiEntry } from 'diffwiki-core';
import {
  bm25SearchProvider,
  defineSearchProvider,
  nativeSearchProvider,
  normalizeEngineName,
  qmdSearchProvider,
  ripgrepSearchProvider,
  SEARCH_PROVIDERS,
  type SearchProvider,
} from './index';

const SAMPLE_WIKI: WikiEntry = {
  id: 'path:/tmp/kb#.',
  slug: 'kb',
  source: { kind: 'local' },
  path: '/tmp/kb',
  repoRoot: '/tmp/kb',
  subPath: '.',
  managed: false,
  writable: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

describe('given defineSearchProvider', () => {
  it('when defining a custom provider, then freezes metadata and preserves the SearchProvider contract', async () => {
    // Arrange
    const types: [string, ...string[]] = ['hybrid', 'keyword'];
    const aliases = ['custom-legacy'];
    const modeLabels: Record<string, string> = { hybrid: 'custom · blended' };

    const provider = defineSearchProvider({
      name: 'custom-engine',
      types,
      aliases,
      modeLabels,
      isAvailable: async () => true,
      search: async (term, wikis) => [
        {
          wiki: wikis[0]?.slug ?? 'kb',
          path: '/tmp/kb/doc.md',
          title: `Match for ${term}`,
          tags: ['custom'],
        },
      ],
      index: async (wikis) => ({ indexed: wikis.length }),
      checkHealth: async () => [{ level: 'ok', message: 'search engine "custom-engine": ready' }],
    });

    types.push('mutated');
    aliases.push('mutated-alias');
    modeLabels.hybrid = 'mutated';

    // Act
    const asGeneric: SearchProvider = provider;
    const available = await asGeneric.isAvailable();
    const hits = await asGeneric.search('tokens', [SAMPLE_WIKI]);
    const indexed = await asGeneric.index?.([SAMPLE_WIKI], { embed: true });
    const health = await asGeneric.checkHealth();

    // Assert
    expect(Object.isFrozen(provider)).toBe(true);
    expect(Object.isFrozen(provider.types)).toBe(true);
    expect(Object.isFrozen(provider.aliases)).toBe(true);
    expect(Object.isFrozen(provider.modeLabels)).toBe(true);
    expect(provider.name).toBe('custom-engine');
    expect(provider.types).toEqual(['hybrid', 'keyword']);
    expect(provider.aliases).toEqual(['custom-legacy']);
    expect(provider.modeLabels).toEqual({ hybrid: 'custom · blended' });
    expect(available).toBe(true);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.title).toBe('Match for tokens');
    expect(indexed).toEqual({ indexed: 1 });
    expect(health).toEqual([{ level: 'ok', message: 'search engine "custom-engine": ready' }]);
  });

  it('when provider name is blank, then throws a validation error', () => {
    // Arrange
    const invalid = () =>
      defineSearchProvider({
        name: '   ',
        types: ['basic'],
        isAvailable: async () => true,
        search: async () => [],
        checkHealth: async () => [],
      });

    // Act & Assert
    expect(invalid).toThrow(/name must be a non-empty string/);
  });

  it('when provider types are empty or contain blanks, then throws a validation error', () => {
    // Arrange
    const emptyTypes = () =>
      defineSearchProvider({
        name: 'empty-types',
        types: [] as unknown as [string, ...string[]],
        isAvailable: async () => true,
        search: async () => [],
        checkHealth: async () => [],
      });
    const blankType = () =>
      defineSearchProvider({
        name: 'blank-type',
        types: ['basic', '  '],
        isAvailable: async () => true,
        search: async () => [],
        checkHealth: async () => [],
      });

    // Act & Assert
    expect(emptyTypes).toThrow(/at least one type/);
    expect(blankType).toThrow(/types must be non-empty strings/);
  });

  it('when provider aliases contain blanks, then throws a validation error', () => {
    // Arrange
    const blankAlias = () =>
      defineSearchProvider({
        name: 'bad-alias',
        types: ['basic'],
        aliases: ['legacy', ''],
        isAvailable: async () => true,
        search: async () => [],
        checkHealth: async () => [],
      });

    // Act & Assert
    expect(blankAlias).toThrow(/aliases must be non-empty strings/);
  });
});

describe('given built-in search providers', () => {
  it('when inspecting SEARCH_PROVIDERS, then exports native, ripgrep, and qmd in canonical order', () => {
    // Arrange & Act
    const names = SEARCH_PROVIDERS.map((p) => p.name);

    // Assert
    expect(Object.isFrozen(SEARCH_PROVIDERS)).toBe(true);
    expect(SEARCH_PROVIDERS).toEqual([bm25SearchProvider, ripgrepSearchProvider, qmdSearchProvider]);
    expect(nativeSearchProvider).toBe(bm25SearchProvider);
    expect(names).toEqual(['native', 'ripgrep', 'qmd']);
    expect(bm25SearchProvider.types).toEqual(['basic']);
    expect(bm25SearchProvider.modeLabels).toEqual({ basic: 'native · bm25' });
    expect(SEARCH_PROVIDERS[0]?.index).toBeUndefined();
    expect(ripgrepSearchProvider.types).toEqual(['fuzzy']);
    expect(ripgrepSearchProvider.aliases).toEqual(['diffwiki-ripgrep']);
    expect(SEARCH_PROVIDERS[1]?.index).toBeUndefined();
    expect(qmdSearchProvider.types).toEqual(['keyword', 'semantic', 'hybrid']);
    expect(qmdSearchProvider.aliases).toEqual(['diffwiki-qmd']);
    expect(typeof qmdSearchProvider.index).toBe('function');
  });

  it('when normalizing engine names and legacy aliases, then resolves via provider metadata', () => {
    // Arrange
    const inputs = [
      'native',
      'native:basic',
      'ripgrep',
      'diffwiki-ripgrep',
      'DIFFWIKI-RIPGREP:fuzzy',
      'qmd',
      'diffwiki-qmd',
      'diffwiki-qmd:hybrid',
      '   ',
      'unknown',
    ];

    // Act
    const resolved = inputs.map((input) => normalizeEngineName(input));

    // Assert
    expect(resolved).toEqual([
      'native',
      'native',
      'ripgrep',
      'ripgrep',
      'ripgrep',
      'qmd',
      'qmd',
      'qmd',
      undefined,
      undefined,
    ]);
  });

  it('when probing bm25SearchProvider readiness, then reports always available and healthy', async () => {
    // Arrange & Act
    const available = await bm25SearchProvider.isAvailable();
    const health = await bm25SearchProvider.checkHealth();

    // Assert
    expect(available).toBe(true);
    expect(health).toEqual([{ level: 'ok', message: 'search engine "native": built-in BM25 ready' }]);
  });
});
