/**
 * Generic Node-only Git CLI extension helpers (checkout-free plumbing, repo
 * inspection, local Git profile, and SHA-aware file timestamps).
 *
 * Contains zero domain logic; callers wrap `GitCommandError` into domain errors
 * where needed.
 *
 * @module
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { createLibLogger } from '../logx';
import { defaultCommandRunner, type CommandRunner } from './processx';

// types -----------------------------------------------------------------------

export interface UpstreamStatus {
  branch?: string;
  ahead: number;
  behind: number;
  hasUpstream: boolean;
}

export interface FileTimestamps {
  /** ISO-8601 creation date — git first-add commit, else filesystem birthtime. */
  created?: string;
  /** ISO-8601 update date — git last commit, else filesystem mtime. */
  updated?: string;
}

export interface RepoDirtyStatus {
  dirty: boolean;
  unpushed: boolean;
  reason?: string;
}

export interface LocalGitUserProfile {
  name?: string;
  email?: string;
}

export class GitCommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GitCommandError';
  }
}

// api -------------------------------------------------------------------------

const log = createLibLogger('tsutils', 'gitx');
const timestampCache = new Map<string, FileTimestamps>();

/** Absolute working-tree root, or undefined when `cwd` is not inside a git repo. */
export async function gitToplevel(
  cwd: string,
  runner: CommandRunner = defaultCommandRunner,
): Promise<string | undefined> {
  return git(cwd, ['rev-parse', '--show-toplevel'], runner);
}

/** True when `cwd` sits inside a linked worktree (not the primary working tree). */
export async function isLinkedWorktree(cwd: string, runner: CommandRunner = defaultCommandRunner): Promise<boolean> {
  const gitDir = await git(cwd, ['rev-parse', '--absolute-git-dir'], runner);
  const commonDir = await git(cwd, ['rev-parse', '--git-common-dir'], runner);
  if (!gitDir || !commonDir) return false;
  const commonAbs = path.isAbsolute(commonDir) ? commonDir : path.resolve(cwd, commonDir);
  const [realGit, realCommon] = await Promise.all([
    fs.realpath(gitDir).catch(() => path.resolve(gitDir)),
    fs.realpath(commonAbs).catch(() => path.resolve(commonAbs)),
  ]);
  return realGit !== realCommon;
}

/** Origin remote URL, or undefined if no `origin` remote is configured. */
export async function remoteOriginUrl(
  cwd: string,
  runner: CommandRunner = defaultCommandRunner,
): Promise<string | undefined> {
  return git(cwd, ['remote', 'get-url', 'origin'], runner);
}

/** Short repo name from the `origin` remote URL (basename, `.git` stripped), or undefined. */
export async function repoRemoteName(
  cwd: string,
  runner: CommandRunner = defaultCommandRunner,
): Promise<string | undefined> {
  const url = await remoteOriginUrl(cwd, runner);
  if (!url) return undefined;
  const base = url.replace(/\/+$/, '').split(/[/:]/).pop() ?? '';
  const name = base.replace(/\.git$/, '');
  return name.length > 0 ? name : undefined;
}

/**
 * Stable identifier for a repository independent of checkout location. Prefers
 * the root commit hash; falls back to normalized origin URL when unborn.
 */
export async function repoId(cwd: string, runner: CommandRunner = defaultCommandRunner): Promise<string | undefined> {
  const roots = await git(cwd, ['rev-list', '--max-parents=0', 'HEAD'], runner);
  if (roots) return `commit:${roots.split('\n')[0]}`;
  const url = await remoteOriginUrl(cwd, runner);
  if (url) return `remote:${url.replace(/\.git$/, '').replace(/\/+$/, '')}`;
  return undefined;
}

/** Current short branch name, or undefined (detached HEAD / not a repo). */
export async function currentBranch(
  cwd: string,
  runner: CommandRunner = defaultCommandRunner,
): Promise<string | undefined> {
  const name = await git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'], runner);
  return name && name !== 'HEAD' ? name : undefined;
}

/** Detect the default remote branch name (falls back to current branch or 'main'). */
export async function defaultRemoteBranch(cwd: string, runner: CommandRunner = defaultCommandRunner): Promise<string> {
  const sym = await git(cwd, ['symbolic-ref', 'refs/remotes/origin/HEAD'], runner);
  if (sym) {
    const match = /refs\/remotes\/origin\/(.+)$/.exec(sym);
    if (match?.[1]) return match[1];
  }
  for (const candidate of ['main', 'master']) {
    const exists = await git(cwd, ['rev-parse', '--verify', `refs/remotes/origin/${candidate}`], runner);
    if (exists) return candidate;
  }
  return (await currentBranch(cwd, runner)) ?? 'main';
}

/** Ahead/behind counts of the current branch versus its upstream. */
export async function upstreamStatus(
  cwd: string,
  runner: CommandRunner = defaultCommandRunner,
): Promise<UpstreamStatus> {
  const branch = await currentBranch(cwd, runner);
  const counts = await git(cwd, ['rev-list', '--left-right', '--count', '@{upstream}...HEAD'], runner);
  if (!counts) return { branch, ahead: 0, behind: 0, hasUpstream: false };
  const [behind, ahead] = counts.split(/\s+/).map((n) => Number.parseInt(n, 10) || 0);
  return { branch, ahead, behind, hasUpstream: true };
}

/** Read local Git `user.name` and `user.email` from `cwd` (or global Git config). */
export async function readLocalGitUserProfile(
  cwd?: string,
  runner: CommandRunner = defaultCommandRunner,
): Promise<LocalGitUserProfile> {
  const [nameRes, emailRes] = await Promise.all([
    runner('git', ['config', '--get', 'user.name'], cwd ? { cwd } : undefined),
    runner('git', ['config', '--get', 'user.email'], cwd ? { cwd } : undefined),
  ]);
  const name = nameRes.exitCode === 0 && nameRes.stdout.trim() ? nameRes.stdout.trim() : undefined;
  const email = emailRes.exitCode === 0 && emailRes.stdout.trim() ? emailRes.stdout.trim() : undefined;
  return { name, email };
}

/** Ensure `cwd` is inside a git repo, running `git init` if not. Returns the toplevel. */
export async function ensureGitRepo(cwd: string, runner: CommandRunner = defaultCommandRunner): Promise<string> {
  const top = await gitToplevel(cwd, runner);
  if (top) return top;
  const initRes = await runner('git', ['init'], { cwd });
  if (initRes.exitCode !== 0) {
    throw new GitCommandError(`git init failed in ${cwd}: ${(initRes.stderr || initRes.stdout).trim()}`);
  }
  const after = await gitToplevel(cwd, runner);
  if (!after) throw new GitCommandError('git init did not produce a repository');
  return after;
}

/** Clone a remote repository into `destDir`. Throws `GitCommandError` on non-zero exit. */
export async function cloneRepo(
  remoteUrl: string,
  destDir: string,
  runner: CommandRunner = defaultCommandRunner,
): Promise<void> {
  await fs.mkdir(path.dirname(destDir), { recursive: true });
  log.debug('cloning {remoteUrl} into {destDir}', { remoteUrl, destDir });
  const res = await runner('git', ['clone', '--', remoteUrl, destDir]);
  if (res.exitCode !== 0) {
    throw new GitCommandError(`git clone failed for "${remoteUrl}": ${(res.stderr || res.stdout).trim()}`);
  }
}

/** Fast-forward pull a remote repository. Throws `GitCommandError` on failure. */
export async function pullFastForward(
  repoRoot: string,
  runner: CommandRunner = defaultCommandRunner,
): Promise<{ branch: string; updated: boolean }> {
  const fetchRes = await runner('git', ['fetch', 'origin'], { cwd: repoRoot });
  if (fetchRes.exitCode !== 0) {
    throw new GitCommandError(`git fetch failed in ${repoRoot}: ${(fetchRes.stderr || fetchRes.stdout).trim()}`);
  }
  const branch = (await currentBranch(repoRoot, runner)) ?? (await defaultRemoteBranch(repoRoot, runner));
  const before = (await runner('git', ['rev-parse', 'HEAD'], { cwd: repoRoot })).stdout.trim();
  const pullRes = await runner('git', ['merge', '--ff-only', `origin/${branch}`], { cwd: repoRoot });
  if (pullRes.exitCode !== 0) {
    throw new GitCommandError(`fast-forward pull failed in ${repoRoot}: ${(pullRes.stderr || pullRes.stdout).trim()}`);
  }
  const after = (await runner('git', ['rev-parse', 'HEAD'], { cwd: repoRoot })).stdout.trim();
  return { branch, updated: before !== after };
}

/** Inspect whether a Git repository has uncommitted changes or unpushed commits. */
export async function isRepoDirtyOrUnpushed(
  repoRoot: string,
  runner: CommandRunner = defaultCommandRunner,
): Promise<RepoDirtyStatus> {
  const exists = await fs
    .stat(repoRoot)
    .then((st) => st.isDirectory())
    .catch(() => false);
  if (!exists) return { dirty: false, unpushed: false };

  const statusRes = await runner('git', ['status', '--porcelain'], { cwd: repoRoot });
  if (statusRes.exitCode !== 0) {
    return { dirty: true, unpushed: false, reason: 'unable to verify git status' };
  }
  const dirty = statusRes.stdout.trim().length > 0;
  const unpushed = await hasUnpushedCommits(repoRoot, runner);
  if (!dirty && !unpushed) return { dirty: false, unpushed: false };
  const reasons: string[] = [];
  if (dirty) reasons.push('uncommitted changes');
  if (unpushed) reasons.push('unpushed commits');
  return { dirty, unpushed, reason: reasons.join(' and ') };
}

/** Clear cached Git/filesystem file timestamps (all entries or entries matching `pathOrRepoPrefix`). */
export function invalidateTimestampCache(pathOrRepoPrefix?: string): void {
  if (!pathOrRepoPrefix) {
    timestampCache.clear();
    return;
  }
  const normalized = path.resolve(pathOrRepoPrefix);
  for (const key of timestampCache.keys()) {
    if (key.includes(normalized)) timestampCache.delete(key);
  }
}

/** Resolve a Git ref to its full 40-character object SHA, or undefined when missing. */
export async function gitRevParse(
  repoRoot: string,
  ref: string,
  runner: CommandRunner = defaultCommandRunner,
): Promise<string | undefined> {
  const res = await runner('git', ['rev-parse', '--verify', '--quiet', ref], { cwd: repoRoot });
  const sha = res.stdout.trim();
  return res.exitCode === 0 && sha.length > 0 ? sha : undefined;
}

/** Read a UTF-8 blob at `<ref>:<repoRelativePath>` without touching the working tree. */
export async function gitShow(
  repoRoot: string,
  ref: string,
  repoRelPath: string,
  runner: CommandRunner = defaultCommandRunner,
): Promise<string | undefined> {
  const cleanRel = repoRelPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const res = await runner('git', ['show', `${ref}:${cleanRel}`], { cwd: repoRoot });
  return res.exitCode === 0 ? res.stdout : undefined;
}

/** List paths under `<ref>` without touching the working tree. */
export async function gitLsTree(
  repoRoot: string,
  ref: string,
  opts?: { dirPath?: string; recursive?: boolean; runner?: CommandRunner },
): Promise<string[]> {
  const runner = opts?.runner ?? defaultCommandRunner;
  const cleanDir = opts?.dirPath?.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const target = cleanDir && cleanDir !== '.' ? `${ref}:${cleanDir}` : ref;
  const args = ['ls-tree', '--name-only'];
  if (opts?.recursive) args.push('-r');
  args.push(target);
  const res = await runner('git', args, { cwd: repoRoot });
  if (res.exitCode !== 0 || !res.stdout.trim()) return [];
  return res.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/** Creation/update timestamps for a file, preferring git history with SHA/ref-aware caching. */
export async function fileTimestamps(
  absPath: string,
  runner: CommandRunner = defaultCommandRunner,
): Promise<FileTimestamps> {
  const dir = path.dirname(absPath);
  const base = path.basename(absPath);
  const headSha = await git(dir, ['rev-parse', '--verify', '--quiet', 'HEAD'], runner);
  const cacheKey = await buildTimestampCacheKey(absPath, headSha);
  const cached = timestampCache.get(cacheKey);
  if (cached) return cached;

  const [addLog, lastLog] = await Promise.all([
    git(dir, ['log', '--follow', '--diff-filter=A', '--format=%aI', '--', base], runner),
    git(dir, ['log', '-1', '--format=%aI', '--', base], runner),
  ]);

  let created = addLog ? addLog.split('\n').filter(Boolean).pop() : undefined;
  let updated = lastLog || undefined;

  if (!created || !updated) {
    const fsDates = await readFsTimestamps(absPath);
    if (!updated) updated = fsDates.updated;
    if (!created) created = fsDates.created;
  }

  const result: FileTimestamps = { created, updated };
  timestampCache.set(cacheKey, result);
  return result;
}

// helpers ---------------------------------------------------------------------

async function git(cwd: string, args: string[], runner: CommandRunner): Promise<string | undefined> {
  const res = await runner('git', args, { cwd });
  if (res.exitCode === 0) return res.stdout.trim();
  log.debug('git {args} failed in {cwd}: {error}', {
    args: args.join(' '),
    cwd,
    error: (res.stderr || res.stdout).trim(),
  });
  return undefined;
}

async function hasUnpushedCommits(repoRoot: string, runner: CommandRunner): Promise<boolean> {
  const upstreamRes = await runner('git', ['rev-list', '--count', '@{upstream}..HEAD'], { cwd: repoRoot });
  if (upstreamRes.exitCode === 0) {
    return (Number.parseInt(upstreamRes.stdout.trim(), 10) || 0) > 0;
  }
  const anyCommits = await runner('git', ['rev-list', '--count', '--all', '--not', '--remotes'], { cwd: repoRoot });
  return anyCommits.exitCode === 0 && (Number.parseInt(anyCommits.stdout.trim(), 10) || 0) > 0;
}

async function buildTimestampCacheKey(absPath: string, headSha: string | undefined): Promise<string> {
  if (headSha) return `${headSha}:${absPath}`;
  try {
    return `fs:${(await fs.stat(absPath)).mtimeMs}:${absPath}`;
  } catch {
    return `fs:missing:${absPath}`;
  }
}

async function readFsTimestamps(absPath: string): Promise<FileTimestamps> {
  try {
    const st = await fs.stat(absPath);
    const updated = st.mtime.toISOString();
    const created = isEpochish(st.birthtime) ? updated : st.birthtime.toISOString();
    return { created, updated };
  } catch {
    return {};
  }
}

function isEpochish(d: Date): boolean {
  return !Number.isFinite(d.getTime()) || d.getTime() <= 0;
}
