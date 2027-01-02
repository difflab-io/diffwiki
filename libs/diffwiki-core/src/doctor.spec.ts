import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readProjectConfig } from './config';
import { doctor } from './doctor';
import { initWiki } from './wikis';

// fixtures --------------------------------------------------------------------

let home: string;

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'diffwiki-doc-'));
  process.env.DIFFWIKI_HOME = home;
});

afterEach(async () => {
  delete process.env.DIFFWIKI_HOME;
  await fs.rm(home, { recursive: true, force: true });
});

// integration -----------------------------------------------------------------

describe('given a freshly initialized local wiki', () => {
  it('when running doctor, then it writes diffwiki.yaml, registers the wiki, and reports healthy diagnostics', async () => {
    // Arrange
    const repo = await fs.mkdtemp(path.join(os.tmpdir(), 'repo-'));

    try {
      // Act
      const entry = await initWiki({ cwd: repo, slug: 'my-wiki', wikiPath: 'docs/wiki', title: 'My Wiki' });
      const realRepo = await fs.realpath(repo);
      const cfg = await readProjectConfig(repo);
      const diagnostics = await doctor();

      // Assert
      expect(entry.managed).toBe(false);
      expect(entry.path).toBe(path.join(realRepo, 'docs/wiki'));
      expect(cfg).toEqual({ title: 'My Wiki', path: 'docs/wiki' });
      expect(diagnostics.some((d) => d.message.includes('my-wiki'))).toBe(true);
    } finally {
      await fs.rm(repo, { recursive: true, force: true });
    }
  });
});
