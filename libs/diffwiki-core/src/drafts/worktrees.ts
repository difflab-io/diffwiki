import fs from 'node:fs/promises';
import path from 'node:path';
import { gitRevParse } from '@diffwiki/tsutils/server/gitx';
import { createLibLogger } from '@diffwiki/tsutils/logx';
import { DiffwikiError } from '../errors';
import { defaultCommandRunner, type CommandRunner } from '../forge';
import { resolveHome, wikiWorktreeDir, wikiWorktreesDir } from '../store';
import type { WikiEntry } from '../types';

// types -----------------------------------------------------------------------

export interface EnsureWorktreeOptions {
  /** Base ref used when creating a brand-new branch (default `origin/<baseBranch>` or `HEAD`). */
  baseRef?: string;
  runner?: CommandRunner;
}

export interface PruneWorktreeOptions {
  runner?: CommandRunner;
}

// api -------------------------------------------------------------------------

const log = createLibLogger('diffwiki', 'worktrees');

/** True when `targetDir` is located inside diffwiki's managed `wikis/<slug>/worktrees/` directory. */
export function isManagedWorktreePath(targetDir: string, home = resolveHome()): boolean {
  const abs = path.resolve(targetDir);
  const wikisRoot = path.resolve(home, 'wikis');
  const rel = path.relative(wikisRoot, abs);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return false;
  const parts = rel.split(path.sep);
  return parts.length >= 3 && parts[1] === 'worktrees';
}

/**
 * Create or reuse a managed linked worktree at `~/.diffwiki/wikis/<slug>/worktrees/<branch-slug>`
 * for editing non-active branches (`learning/<topic>`, `publish/<slug>`) without touching
 * the primary checkout on `user/<username>`.
 */
export async function ensureManagedWorktree(
  entry: Pick<WikiEntry, 'slug' | 'repoRoot' | 'source'>,
  branch: string,
  opts?: EnsureWorktreeOptions,
): Promise<string> {
  const runner = opts?.runner ?? defaultCommandRunner;
  const worktreePath = wikiWorktreeDir(entry.slug, branch);
  await fs.mkdir(wikiWorktreesDir(entry.slug), { recursive: true });

  if (entry.source.remoteUrl) {
    await runner('git', ['fetch', '--prune', 'origin'], { cwd: entry.repoRoot });
  }

  if (await isBranchCheckedOutAt(entry.repoRoot, branch, runner)) {
    return entry.repoRoot;
  }

  const remoteBranchRef = `refs/remotes/origin/${branch}`;
  const hasRemoteBranch = Boolean(await gitRevParse(entry.repoRoot, remoteBranchRef, runner));
  const hasLocalBranch = Boolean(await gitRevParse(entry.repoRoot, `refs/heads/${branch}`, runner));

  if (
    await tryReuseExistingWorktree(entry, worktreePath, branch, hasRemoteBranch ? remoteBranchRef : undefined, runner)
  ) {
    return worktreePath;
  }

  const baseRef = opts?.baseRef ?? (await resolveWorktreeBaseRef(entry, runner));
  const addArgs = buildWorktreeAddArgs(
    worktreePath,
    branch,
    hasLocalBranch,
    hasRemoteBranch ? remoteBranchRef : undefined,
    baseRef,
  );
  const res = await runner('git', addArgs, { cwd: entry.repoRoot });
  if (res.exitCode !== 0) {
    throw new DiffwikiError(`git worktree add failed for "${branch}": ${(res.stderr || res.stdout).trim()}`);
  }

  if (hasLocalBranch && hasRemoteBranch) {
    await runner('git', ['merge', '--ff-only', remoteBranchRef], { cwd: worktreePath });
  }

  log.debug('ensured managed worktree', { wiki: entry.slug, branch, worktreePath });
  return worktreePath;
}

/** Remove and prune a managed linked worktree for `branch`. */
export async function pruneManagedWorktree(
  entry: Pick<WikiEntry, 'slug' | 'repoRoot'>,
  branch: string,
  opts?: PruneWorktreeOptions,
): Promise<void> {
  const runner = opts?.runner ?? defaultCommandRunner;
  const worktreePath = wikiWorktreeDir(entry.slug, branch);
  await runner('git', ['worktree', 'remove', '--force', worktreePath], { cwd: entry.repoRoot });
  await fs.rm(worktreePath, { recursive: true, force: true }).catch(() => undefined);
  await runner('git', ['worktree', 'prune'], { cwd: entry.repoRoot });
  log.debug('pruned managed worktree', { wiki: entry.slug, branch });
}

// helpers ---------------------------------------------------------------------

async function isBranchCheckedOutAt(repoDir: string, branch: string, runner: CommandRunner): Promise<boolean> {
  const res = await runner('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: repoDir });
  return res.exitCode === 0 && res.stdout.trim() === branch;
}

async function resolveWorktreeBaseRef(
  entry: Pick<WikiEntry, 'repoRoot' | 'source'>,
  runner: CommandRunner,
): Promise<string> {
  const baseBranch = entry.source.defaultBranch ?? 'main';
  const originRef = `refs/remotes/origin/${baseBranch}`;
  if (await gitRevParse(entry.repoRoot, originRef, runner)) return originRef;
  const localRef = `refs/heads/${baseBranch}`;
  if (await gitRevParse(entry.repoRoot, localRef, runner)) return localRef;
  return 'HEAD';
}

async function tryReuseExistingWorktree(
  entry: Pick<WikiEntry, 'slug' | 'repoRoot'>,
  worktreePath: string,
  branch: string,
  remoteBranchRef: string | undefined,
  runner: CommandRunner,
): Promise<boolean> {
  if (!(await pathExists(path.join(worktreePath, '.git')))) {
    await fs.rm(worktreePath, { recursive: true, force: true });
    await runner('git', ['worktree', 'prune'], { cwd: entry.repoRoot });
    return false;
  }
  if (!(await isBranchCheckedOutAt(worktreePath, branch, runner))) {
    await pruneManagedWorktree(entry, branch, { runner });
    return false;
  }
  if (remoteBranchRef) {
    const mergeRes = await runner('git', ['merge', '--ff-only', remoteBranchRef], { cwd: worktreePath });
    if (mergeRes.exitCode !== 0) {
      log.debug('managed worktree not fast-forwardable; keeping local commits for caller merge', {
        wiki: entry.slug,
        branch,
      });
    }
  }
  return true;
}

function buildWorktreeAddArgs(
  worktreePath: string,
  branch: string,
  hasLocalBranch: boolean,
  remoteBranchRef: string | undefined,
  baseRef: string,
): string[] {
  if (hasLocalBranch) return ['worktree', 'add', worktreePath, branch];
  return ['worktree', 'add', '-b', branch, worktreePath, remoteBranchRef ?? baseRef];
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}
