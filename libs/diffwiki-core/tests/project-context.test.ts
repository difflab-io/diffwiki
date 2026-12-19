import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readContext, readContextWikis, setContextWikis } from '../src';

describe('setContextWikis', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dw-proj-ctx-'));
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  const read = (d: string) => fs.readFile(path.join(d, 'diffwiki.yaml'), 'utf8');

  describe('given no diffwiki.yaml', () => {
    it('then creates diffwiki.yaml with a context.wikis block', async () => {
      // Arrange & Act
      await setContextWikis(dir, ['personal', 'team']);

      // Assert
      expect(await readContextWikis(dir)).toEqual(['personal', 'team']);
    });
  });

  describe('given an existing single-path diffwiki.yaml with comments', () => {
    beforeEach(async () => {
      await fs.writeFile(
        path.join(dir, 'diffwiki.yaml'),
        '# header comment\ntitle: Docs\npath: wiki # inline\n',
        'utf8',
      );
    });

    it('then preserves existing keys and comments when updating context', async () => {
      // Arrange & Act
      await setContextWikis(dir, ['docs', 'knowledge-base'], ['api']);
      const out = await read(dir);
      const ctx = await readContext(dir);

      // Assert
      expect(out).toContain('# header comment');
      expect(out).toContain('# inline');
      expect(out).toContain('path: wiki');
      expect(ctx).toEqual({ wikis: ['docs', 'knowledge-base'], paths: ['api'] });
    });

    it('then replaces the list on subsequent sets and supports clearing', async () => {
      // Arrange
      await setContextWikis(dir, ['a', 'b']);

      // Act
      await setContextWikis(dir, ['x']);
      const afterReplace = await readContextWikis(dir);
      await setContextWikis(dir, []);
      const afterClear = await readContextWikis(dir);

      // Assert
      expect(afterReplace).toEqual(['x']);
      expect(afterClear).toEqual([]);
    });
  });
});
