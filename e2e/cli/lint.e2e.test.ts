import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { registerWiki } from 'diffwiki-core';
import { run } from './helpers';

let home: string;
let originalCwd: string;

beforeEach(async () => {
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-home-')));
  process.env.DIFFWIKI_HOME = home;
  originalCwd = process.cwd();
});
afterEach(async () => {
  process.chdir(originalCwd);
  delete process.env.DIFFWIKI_HOME;
  await fs.rm(home, { recursive: true, force: true });
});

describe('diffwiki lint', () => {
  it('reports errors and exits non-zero for a bad article', async () => {
    const kbDir = path.join(home, 'wikis', 'kb', 'repo');
    await fs.mkdir(kbDir, { recursive: true });
    await registerWiki({
      id: `path:${kbDir}#.`,
      slug: 'kb',
      source: { kind: 'local' },
      path: kbDir,
      repoRoot: kbDir,
      subPath: '.',
      managed: true,
      writable: true,
      createdAt: new Date().toISOString(),
    });
    await run(['article', 'create', 'kb:Good', '-b', 'See [ref](https://example.com) for details.']);
    await run(['article', 'create', 'kb:Bad', '-b', 'no links here at all', '--status', 'draft']);
    const res = await run(['lint', '-w', 'kb']);
    expect(res.ok).toBe(false);
    expect(res.out).toContain('References');
    expect(res.out).toContain('draft');
    expect(res.out).toContain('error(s)');
  });

  describe('given directory articles with colocated .meta/ records', () => {
    it('when running diffwiki lint, then .meta/ files are excluded from lint findings', async () => {
      // Arrange
      const kbDir = path.join(home, 'wikis', 'kb', 'repo');
      await fs.mkdir(kbDir, { recursive: true });
      await registerWiki({
        id: `path:${kbDir}#.`,
        slug: 'kb',
        source: { kind: 'local' },
        path: kbDir,
        repoRoot: kbDir,
        subPath: '.',
        managed: true,
        writable: true,
        createdAt: new Date().toISOString(),
      });
      await run([
        'article',
        'create',
        'kb:Clean Recipe',
        '-t',
        'recipe,typescript',
        '-b',
        'A concise verified recipe that exceeds the minimum token budget with enough concrete detail for readers. See [official documentation](https://example.com) for full background and configuration options.\n',
      ]);
      const rec = JSON.parse(
        (await run(['meta', 'new', 'kb:clean-recipe', '--template', 'session-learning', '--title', 'Note', '--json']))
          .out,
      );
      await fs.appendFile(rec.path, '\nUnlinted raw note without links.\n');

      // Act
      const res = await run(['lint', '-w', 'kb']);

      // Assert
      expect(res.ok, res.out + res.err).toBe(true);
      expect(res.out).not.toContain('.meta');
    });
  });
});
