import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from './helpers';

let home: string;
let repoDir: string;
let prevCwd: string;

beforeEach(async () => {
  prevCwd = process.cwd();
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'diffwiki-e2e-')));
  repoDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'diffwiki-repo-')));
  process.env.DIFFWIKI_HOME = home;
  process.chdir(repoDir);
});

afterEach(async () => {
  process.chdir(prevCwd);
  delete process.env.DIFFWIKI_HOME;
  await fs.rm(home, { recursive: true, force: true });
  await fs.rm(repoDir, { recursive: true, force: true });
});

describe('given a writable wiki', () => {
  beforeEach(async () => {
    expect((await run(['init', '-n', 'notes', '-p', 'wiki'])).ok).toBe(true);
    expect((await run(['config', 'set', 'defaultWiki', 'notes'])).ok).toBe(true);
  });

  describe('when creating an article', () => {
    it('then it writes <slug>/index.md', async () => {
      // Arrange / Act
      const added = await run(['article', 'create', 'notes:Hello World', '-b', '# Hi', '-t', 'a,b', '-t', 'c']);
      const articlePath = added.out.trim();

      // Assert
      expect(added.ok, added.err).toBe(true);
      expect(articlePath.endsWith(path.join('hello-world', 'index.md'))).toBe(true);
      await expect(fs.access(articlePath)).resolves.toBeUndefined();
    });

    it('then it seeds <slug>/.meta/META.md', async () => {
      // Arrange / Act
      const added = await run(['article', 'create', 'notes:Hello World', '-b', '# Hi']);
      const articleDir = path.dirname(added.out.trim());
      const manifestPath = path.join(articleDir, '.meta', 'META.md');

      // Assert
      expect(added.ok, added.err).toBe(true);
      await expect(fs.access(manifestPath)).resolves.toBeUndefined();
    });
  });

  it('when creating an article with a dot-prefixed segment like .meta, then it exits non-zero without writing files', async () => {
    // Arrange / Act
    const blocked = await run(['article', 'create', 'notes:.meta', '-b', '# Nope']);

    // Assert
    expect(blocked.ok).toBe(false);
    await expect(fs.access(path.join(repoDir, 'wiki', '.meta', 'index.md'))).rejects.toThrow();
  });

  describe('when updating, tagging, searching, and removing an article', () => {
    it('then updates and tags succeed and remove deletes index.md while keeping <slug>/.meta/ on disk', async () => {
      // Arrange
      const added = await run(['article', 'create', 'notes:Hello World', '-b', '# Hi', '-t', 'a,b', '-t', 'c']);
      const articlePath = added.out.trim();
      const metaManifest = path.join(path.dirname(articlePath), '.meta', 'META.md');

      // Act
      const list = await run(['list']);
      const q = await run(['search', 'query', 'hello']);
      const added2 = await run(['article', 'create', 'From Default', '-t', 'x']);
      const updated1 = await run(['article', 'update', 'notes:hello-world', '-b', '# Hi again']);
      const updated2 = await run(['article', 'update', 'notes:hello-world', '-t', 'temp']);
      const addedTags = await run(['tags', 'add', 'notes:hello-world', 'd,e']);
      const removedTags = await run(['tags', 'remove', 'notes:hello-world', 'a']);
      const setTags = await run(['tags', 'set', 'notes:hello-world', 'only']);
      const removed = await run(['article', 'remove', 'notes:hello-world']);

      // Assert
      expect(list.out).toContain('notes');
      expect(list.out).toContain('[local:writable]');
      expect(q.out).toContain('Hello World');
      expect(added2.ok).toBe(true);
      expect(updated1.ok).toBe(true);
      expect(updated2.ok).toBe(true);
      expect(addedTags.ok).toBe(true);
      expect(removedTags.ok).toBe(true);
      expect(setTags.out).toContain('only');
      expect(removed.ok).toBe(true);
      await expect(fs.access(articlePath)).rejects.toThrow();
      await expect(fs.access(metaManifest)).resolves.toBeUndefined();
    });
  });
});
