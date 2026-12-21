import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from './helpers';

const exec = promisify(execFile);
const g = (cwd: string, args: string[]) => exec('git', args, { cwd });

let home: string;
let repo: string;
let originalCwd: string;

beforeEach(async () => {
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-home-')));
  repo = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-repo-')));
  process.env.DIFFWIKI_HOME = home;
  originalCwd = process.cwd();
  await g(repo, ['init']);
  await g(repo, ['config', 'user.email', 't@t.dev']);
  await g(repo, ['config', 'user.name', 'T']);
  await fs.mkdir(path.join(repo, 'docs', 'intro'), { recursive: true });
  await fs.writeFile(path.join(repo, 'docs', 'intro', 'index.md'), '---\ntitle: Intro\n---\n# Intro\n', 'utf8');
  await g(repo, ['add', '.']);
  await g(repo, ['commit', '-m', 'init']);
  process.chdir(repo);
});

afterEach(async () => {
  process.chdir(originalCwd);
  delete process.env.DIFFWIKI_HOME;
  await fs.rm(home, { recursive: true, force: true });
  await fs.rm(repo, { recursive: true, force: true });
});

describe('diffwiki add (local repo with docs/)', () => {
  it('adds the current repo and lists it as [local:writable]', async () => {
    const res = await run(['add', '.']);
    expect(res.ok, res.err).toBe(true);
    expect(res.out).toContain('Added wiki');
    const list = await run(['list']);
    expect(list.out).toContain('[local:writable]');
  });

  it('refuses to add the same repo twice', async () => {
    expect((await run(['add', '.'])).ok).toBe(true);
    const again = await run(['add', '.']);
    expect(again.ok).toBe(false);
    expect(again.err).toContain('WikiAlreadyAddedError');
  });

  it('refuses a linked worktree', async () => {
    const wt = path.join(await fs.realpath(os.tmpdir()), `dw-wt-${Date.now()}`);
    await g(repo, ['worktree', 'add', wt]);
    process.chdir(wt);
    try {
      const res = await run(['add', '.']);
      expect(res.ok).toBe(false);
      expect(res.err).toContain('worktree');
    } finally {
      process.chdir(repo);
      await g(repo, ['worktree', 'remove', '--force', wt]).catch(() => {});
      await fs.rm(wt, { recursive: true, force: true });
    }
  });
});
