import fs from 'node:fs/promises';
import path from 'node:path';
import { DiffwikiError } from './errors';
import { defaultCommandRunner, type CommandRunner } from './forge';
import { gitRevParse } from './git';
import { getLogger } from './logger';
import { resolveHome, wikiWorktreeDir, wikiWorktreesDir } from './paths';
import type { WikiEntry } from './types';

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

const log = getLogger('worktrees');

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

  const hasRemote = Boolean(entry.source.remoteUrl);
  if (hasRemote) {
    await runner('git', ['fetch', '--prune', 'origin'], { cwd: entry.repoRoot });
  }

  const baseBranch = entry.source.defaultBranch ?? 'main';
  const defaultBaseRef =
    opts?.baseRef ??
    ((await gitRevParse(entry.repoRoot, `refs/remotes/origin/${baseBranch}`, runner))
      ? `refs/remotes/origin/${baseBranch}`
      : (await gitRevParse(entry.repoRoot, `refs/heads/${baseBranch}`, runner))
        ? `refs/heads/${baseBranch}`
        : 'HEAD');

  const remoteBranchRef = `refs/remotes/origin/${branch}`;
  const localBranchRef = `refs/heads/${branch}`;
  const hasRemoteBranch = Boolean(await gitRevParse(entry.repoRoot, remoteBranchRef, runner));
  const hasLocalBranch = Boolean(await gitRevParse(entry.repoRoot, localBranchRef, runner));

  // If the primary repo itself is already on `branch`, avoid Git's duplicate-branch worktree error.
  const currentPrimary = await runner('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: entry.repoRoot });
  if (currentPrimary.exitCode === 0 && currentPrimary.stdout.trim() === branch) {
    return entry.repoRoot;
  }

  const exists = await pathExists(path.join(worktreePath, '.git'));
  if (exists) {
    const wtBranch = await runner('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: worktreePath });
    if (wtBranch.exitCode === 0 && wtBranch.stdout.trim() === branch) {
      if (hasRemoteBranch) {
        const mergeRes = await runner('git', ['merge', '--ff-only', remoteBranchRef], { cwd: worktreePath });
        if (mergeRes.exitCode !== 0) {
          log.debug('managed worktree not fast-forwardable; keeping local commits for caller merge', {
            wiki: entry.slug,
            branch,
          });
        }
      }
      return worktreePath;
    }
    await pruneManagedWorktree(entry, branch, { runner });
  } else {
    // Clean any stale directory leftover before `git worktree add`.
    await fs.rm(worktreePath, { recursive: true, force: true });
    await runner('git', ['worktree', 'prune'], { cwd: entry.repoRoot });
  }

  let addArgs: string[];
  if (hasLocalBranch) {
    addArgs = ['worktree', 'add', worktreePath, branch];
  } else if (hasRemoteBranch) {
    addArgs = ['worktree', 'add', '-b', branch, worktreePath, remoteBranchRef];
  } else {
    addArgs = ['worktree', 'add', '-b', branch, worktreePath, defaultBaseRef];
  }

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

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}
