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

describe('global wiki lifecycle', () => {
  it('init -> config -> article create -> list -> search -> update -> tags -> remove', async () => {
    // Arrange
    expect((await run(['init', '-n', 'notes', '-p', 'wiki'])).ok).toBe(true);
    expect((await run(['config', 'set', 'defaultWiki', 'notes'])).ok).toBe(true);

    // Act
    const added = await run(['article', 'create', 'notes:Hello World', '-b', '# Hi', '-t', 'a,b', '-t', 'c']);
    const articlePath = added.out.trim();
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
    expect(added.ok, added.err).toBe(true);
    expect(articlePath.endsWith('hello-world.md')).toBe(true);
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
    await expect(fs.access(articlePath)).rejects.toBeTruthy();
  });

  it('sets audience/status on create and toggles them on update', async () => {
    // Arrange
    await run(['init', '-n', 'notes', '-p', 'wiki']);

    // Act
    const created = await run([
      'article',
      'create',
      'notes:Secret',
      '-b',
      '# Secret',
      '--audience',
      'private',
      '--status',
      'draft',
    ]);
    const file = created.out.trim();
    const initialFm = await fs.readFile(file, 'utf8');
    const updated = await run(['article', 'update', 'notes:secret', '--audience', 'public']);
    const nextFm = await fs.readFile(file, 'utf8');

    // Assert
    expect(created.ok).toBe(true);
    expect(initialFm).toContain('audience: private');
    expect(initialFm).toContain('status: draft');
    expect(updated.ok).toBe(true);
    expect(nextFm).not.toContain('audience:');
    expect(nextFm).toContain('status: draft');
  });

  it('reports a clean error when no default wiki is set', async () => {
    // Arrange & Act
    const res = await run(['article', 'create', 'Orphan', '-t', 'x']);

    // Assert
    expect(res.ok).toBe(false);
    expect(res.err).toContain('no default wiki');
  });

  it('removes an article from the default wiki without a wiki prefix', async () => {
    // Arrange
    await run(['init', '-n', 'notes', '-p', 'wiki']);
    await run(['config', 'set', 'defaultWiki', 'notes']);
    const created = await run(['article', 'create', 'Scratch Idea', '-t', 'note']);
    const articlePath = created.out.trim();

    // Act
    const removed = await run(['article', 'remove', 'scratch-idea']);

    // Assert
    expect(removed.ok).toBe(true);
    await expect(fs.access(articlePath)).rejects.toBeTruthy();
  });
});
