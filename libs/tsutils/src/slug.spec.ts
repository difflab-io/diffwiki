import { describe, expect, it } from 'vitest';
import { slugify, slugifyPath } from './slug';

describe('given slug helpers', () => {
  it('when slugifying titles and headings, then produces lowercase hyphenated slugs with fallback', () => {
    // Arrange & Act
    const heading = slugify('## Hello, World! (v2)');
    const empty = slugify('!!!');

    // Assert
    expect(heading).toBe('hello-world-v2');
    expect(empty).toBe('untitled');
  });

  it('when slugifying nested paths, then preserves slash separators across segments', () => {
    // Arrange & Act
    const nested = slugifyPath(' Guide / Getting Started / FAQ? ');

    // Assert
    expect(nested).toBe('guide/getting-started/faq');
  });
});
