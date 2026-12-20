import { describe, expect, it } from 'vitest';
import { assertPathInsideDir, ensureTrailingSlash, stripBasePath, withBasePath } from './pathx';

describe('given pathx helpers', () => {
  it('when applying and stripping a base mount path, then avoids duplicate slashes and restores root', () => {
    // Arrange & Act
    const mounted = withBasePath('notes/intro', '/diffwiki/');
    const stripped = stripBasePath('/diffwiki/notes/intro', '/diffwiki/');
    const strippedRoot = stripBasePath('/diffwiki', '/diffwiki/');

    // Assert
    expect(mounted).toBe('/diffwiki/notes/intro');
    expect(stripped).toBe('/notes/intro');
    expect(strippedRoot).toBe('/');
    expect(ensureTrailingSlash('docs')).toBe('/docs/');
  });

  it('when checking directory containment, then allows nested paths and rejects escapes', () => {
    // Arrange
    const root = '/tmp/wiki-root';

    // Act & Assert
    expect(assertPathInsideDir(root, '/tmp/wiki-root/notes/intro.md')).toBe('/tmp/wiki-root/notes/intro.md');
    expect(() => assertPathInsideDir(root, '/tmp/wiki-root-other/secret.md')).toThrow(/escapes root directory/);
    expect(() => assertPathInsideDir(root, '/tmp/wiki-root/../secret.md')).toThrow(/escapes root directory/);
  });
});
