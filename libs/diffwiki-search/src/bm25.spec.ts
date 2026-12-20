import { describe, expect, it } from 'vitest';
import { rankDocs, tokenize, type SearchDoc } from './bm25';

describe('given BM25 search ranking', () => {
  it('when tokenizing text, then lowercases and drops punctuation', () => {
    // Arrange & Act
    const tokens = tokenize('Diffwiki: Fast, Git-Native v2!');

    // Assert
    expect(tokens).toEqual(['diffwiki', 'fast', 'git', 'native', 'v2']);
  });

  it('when ranking documents, then prioritizes title and tag matches over body-only matches', () => {
    // Arrange
    const docs: SearchDoc[] = [
      {
        wiki: 'notes',
        slug: 'body-only',
        title: 'General Notes',
        tags: [],
        fields: { title: ['general', 'notes'], tags: [], wiki: ['notes'], body: ['sqlite', 'notes'] },
      },
      {
        wiki: 'notes',
        slug: 'title-match',
        title: 'SQLite Guide',
        tags: ['sqlite'],
        fields: { title: ['sqlite', 'guide'], tags: ['sqlite'], wiki: ['notes'], body: ['overview'] },
      },
    ];

    // Act
    const ranked = rankDocs('sqlite', docs);

    // Assert
    expect(ranked[0]?.slug).toBe('title-match');
    expect(ranked[0]?.score).toBe(1);
    expect(ranked[1]?.slug).toBe('body-only');
    expect(ranked[1]?.score ?? 0).toBeLessThan(1);
  });
});
