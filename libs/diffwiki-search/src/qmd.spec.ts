import { describe, expect, it } from 'vitest';
import { parseQmdStatus } from './qmd/engine';
import { sanitizeSnippet, splitQmdPath } from './qmd/snippet';
import { blankFrontmatter, contextText } from './qmd/stripped';

describe('given qmd helper utilities', () => {
  it('when blanking YAML frontmatter, then preserves exact line count for source line numbers', () => {
    // Arrange
    const raw = '---\ntitle: Demo\ntags:\n  - a\n---\n# Heading\nBody text\n';

    // Act
    const stripped = blankFrontmatter(raw);

    // Assert
    expect(stripped).not.toContain('title: Demo');
    expect(stripped.split('\n')).toHaveLength(raw.split('\n').length);
    expect(stripped).toContain('# Heading');
  });

  it('when sanitizing qmd snippets and paths, then strips hunk headers and splits wiki/relPath', () => {
    // Arrange
    const rawChunk = '1: @@ -1,4 @@\n2: ## **Hello** `world`\n3: Visit [docs](https://example.com)';

    // Act
    const snippet = sanitizeSnippet(rawChunk);
    const loc = splitQmdPath({ file: 'qmd://notes/guide/setup.md' });
    const status = parseQmdStatus('Total: 12\nPending: 3\n');

    // Assert
    expect(snippet).toBe('Hello world Visit docs');
    expect(loc).toEqual({ wiki: 'notes', relPath: 'guide/setup.md' });
    expect(status).toEqual({ docsIndexed: 12, embeddingsPending: 3 });
    expect(contextText({ title: 'Demo', tags: ['a', 'b'] })).toBe('Title: Demo. Tags: a, b');
  });
});
