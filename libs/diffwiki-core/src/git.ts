import {
  cloneRepo as gitxCloneRepo,
  currentBranch,
  defaultRemoteBranch,
  ensureGitRepo,
  fileTimestamps,
  GitCommandError,
  gitLsTree,
  gitRevParse,
  gitShow,
  gitToplevel,
  invalidateTimestampCache,
  isLinkedWorktree,
  isRepoDirtyOrUnpushed,
  pullFastForward as gitxPullFastForward,
  readLocalGitUserProfile,
  remoteOriginUrl,
  repoId,
  repoRemoteName,
  upstreamStatus,
  type FileTimestamps,
  type LocalGitUserProfile,
  type RepoDirtyStatus,
  type UpstreamStatus,
} from '@diffwiki/tsutils/server/gitx';
import { defaultCommandRunner, type CommandRunner } from '@diffwiki/tsutils/server/processx';
import { DiffwikiError } from './errors';

// types -----------------------------------------------------------------------

export type { FileTimestamps, LocalGitUserProfile, RepoDirtyStatus, UpstreamStatus };

// api -------------------------------------------------------------------------

export {
  currentBranch,
  defaultRemoteBranch,
  ensureGitRepo,
  fileTimestamps,
  gitLsTree,
  gitRevParse,
  gitShow,
  gitToplevel,
  invalidateTimestampCache,
  isLinkedWorktree,
  isRepoDirtyOrUnpushed,
  readLocalGitUserProfile,
  remoteOriginUrl,
  repoId,
  repoRemoteName,
  upstreamStatus,
};

/** Clone a remote repository into `destDir`, mapping Git errors to `DiffwikiError`. */
export async function cloneRepo(
  remoteUrl: string,
  destDir: string,
  runner: CommandRunner = defaultCommandRunner,
): Promise<void> {
  try {
    await gitxCloneRepo(remoteUrl, destDir, runner);
  } catch (err) {
    if (err instanceof GitCommandError) throw new DiffwikiError(err.message);
    throw err;
  }
}

/** Fast-forward pull a remote repository, mapping Git errors to `DiffwikiError`. */
export async function pullFastForward(
  repoRoot: string,
  runner: CommandRunner = defaultCommandRunner,
): Promise<{ branch: string; updated: boolean }> {
  try {
    return await gitxPullFastForward(repoRoot, runner);
  } catch (err) {
    if (err instanceof GitCommandError) throw new DiffwikiError(err.message);
    throw err;
  }
}
