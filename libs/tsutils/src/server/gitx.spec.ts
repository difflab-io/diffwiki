import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fileTimestamps } from './gitx';

// unit ------------------------------------------------------------------------

describe('given a local directory with untracked or missing files', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-ts-')));
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('when reading file timestamps for an untracked file, then it falls back to valid ISO-8601 filesystem timestamps', async () => {
    // Arrange
    const file = path.join(dir, 'note.md');
    await fs.writeFile(file, '# note\n');

    // Act
    const ts = await fileTimestamps(file);

    // Assert
    expect(typeof ts.updated).toBe('string');
    expect(typeof ts.created).toBe('string');
    expect(Number.isNaN(new Date(ts.updated!).getTime())).toBe(false);
    expect(Number.isNaN(new Date(ts.created!).getTime())).toBe(false);
  });

  it('when reading file timestamps for a nonexistent path, then it returns empty timestamps without throwing', async () => {
    // Arrange
    const missing = path.join(dir, 'does-not-exist.md');

    // Act
    const ts = await fileTimestamps(missing);

    // Assert
    expect(ts.created).toBeUndefined();
    expect(ts.updated).toBeUndefined();
  });
});
