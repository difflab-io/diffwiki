import { describe, expect, it } from 'vitest';
import { parseHtmd, serializeHtmd } from './htmd';

// unit ------------------------------------------------------------------------

describe('given Markdown documents parsed and serialized with the HTMD codec', () => {
  it('when round-tripping headings, inline marks, relative links, GFM tables, task lists, and Mermaid fences, then structure stays intact', () => {
    // Arrange
    const source = [
      '# Architecture Overview',
      '',
      'Use **bold**, *italic*, `inline code`, and [sibling links](./other.md) or [parent](../root.md).',
      '',
      '| Component | Responsibility |',
      '| --- | --- |',
      '| Core | Storage and sync |',
      '| UI | Graphical editing |',
      '',
      '- [x] Parse Markdown',
      '- [ ] Serialize updates',
      '',
      '```mermaid',
      'flowchart TD',
      '  A[Draft] --> B[Published]',
      '```',
      '',
      '```ts',
      'export const answer = 42;',
      '```',
      '',
    ].join('\n');

    // Act
    const parsed = parseHtmd(source);
    const serialized = serializeHtmd(parsed.document);

    // Assert
    expect(parsed.hasUnsupportedBlocks).toBe(false);
    expect(serialized).toContain('# Architecture Overview');
    expect(serialized).toContain('**bold**');
    expect(serialized).toContain('*italic*');
    expect(serialized).toContain('`inline code`');
    expect(serialized).toContain('[sibling links](./other.md)');
    expect(serialized).toContain('[parent](../root.md)');
    expect(serialized).toContain('| Component');
    expect(serialized).toContain('| Core');
    expect(serialized).toContain('- [x] Parse Markdown');
    expect(serialized).toContain('- [ ] Serialize updates');
    expect(serialized).toContain('```mermaid\nflowchart TD\n  A[Draft] --> B[Published]\n```');
    expect(serialized).toContain('```ts\nexport const answer = 42;\n```');
    expect(serialized).not.toContain('\n\n\n');
  });

  it('when an HTML block appears in Markdown, then htmdUnparsedBlock preserves its raw source verbatim', () => {
    // Arrange
    const source = [
      '## Notes',
      '',
      '<details>',
      '<summary>Expand</summary>',
      'Hidden body',
      '</details>',
      '',
      'After block.',
      '',
    ].join('\n');

    // Act
    const parsed = parseHtmd(source);
    const serialized = serializeHtmd(parsed.document);

    // Assert
    expect(parsed.hasUnsupportedBlocks).toBe(true);
    expect(serialized).toContain('<details>\n<summary>Expand</summary>\nHidden body\n</details>');
    expect(serialized).toContain('After block.');
  });

  it('when given empty input, then parseHtmd returns an empty editable paragraph and serializes cleanly', () => {
    // Arrange & Act
    const parsed = parseHtmd('   ');
    const serialized = serializeHtmd(parsed.document);

    // Assert
    expect(parsed.document.type).toBe('doc');
    expect(parsed.hasUnsupportedBlocks).toBe(false);
    expect(serialized).toBe('');
  });
});
