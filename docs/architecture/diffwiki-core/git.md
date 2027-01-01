# `git.ts`: software architecture

## Overview

`libs/diffwiki-core/src/git.ts` delegates generic Git plumbing to [`@diffwiki/tsutils/server/gitx`](../tsutils.md) (`gitRevParse`, `gitShow`, `gitLsTree`, `readLocalGitUserProfile`, `fileTimestamps`, `invalidateTimestampCache`) and maps `GitCommandError` into `DiffwikiError` for `cloneRepo` and `pullFastForward`.

## Requirement

### Functional

- Read blobs (`gitShow`), list trees (`gitLsTree`), and resolve commit SHAs (`gitRevParse`) strictly checkout-free without mutating the working tree.
- Detect repository toplevel, linked worktree status, default remote branch, upstream ahead/behind counts, and dirty/unpushed clone status.
- Cache per-file Git timestamps keyed by repository HEAD SHA/ref and support targeted invalidation after commits or merges.

### Non-Functional

- Testability: route every Git invocation through injectable `CommandRunner` (`forge.ts`) so tests stub or rewrite remotes deterministically.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  Callers["history.ts, sync.ts, learning-pr.ts, publish.ts, worktrees.ts, wikis.ts, repo.ts, project.ts, site.ts"] --> Git["git.ts"]
  Git --> Forge["forge.ts (defaultCommandRunner, CommandRunner)"]
```

### Interfaces and Contracts

```ts
import { fileTimestamps, gitLsTree, gitRevParse, gitShow, invalidateTimestampCache } from 'diffwiki-core';

const sha = await gitRevParse(repoRoot, 'origin/main');
const md = await gitShow(repoRoot, sha!, 'recipes/setup/index.md');
const metaFiles = await gitLsTree(repoRoot, sha!, { dirPath: 'recipes/setup/.meta/records', recursive: true });
const ts = await fileTimestamps(repoRoot, 'recipes/setup/index.md');
invalidateTimestampCache(repoRoot);
```

#### Core Types & Functions

```ts
interface UpstreamStatus { ahead: number; behind: number }
interface FileTimestamps { createdAt?: string; updatedAt?: string }
interface RepoDirtyStatus { dirty: boolean; unpushed: boolean; details: string[] }

function gitToplevel(dir: string, runner?: CommandRunner): Promise<string | undefined>;
function isLinkedWorktree(dir: string, runner?: CommandRunner): Promise<boolean>;
function remoteOriginUrl(repoRoot: string, runner?: CommandRunner): Promise<string | undefined>;
function repoRemoteName(remoteUrl: string): string;
function repoId(repoRoot: string, runner?: CommandRunner): Promise<string>;
function currentBranch(repoRoot: string, runner?: CommandRunner): Promise<string | undefined>;
function defaultRemoteBranch(repoRoot: string, runner?: CommandRunner): Promise<string | undefined>;
function upstreamStatus(repoRoot: string, runner?: CommandRunner): Promise<UpstreamStatus | undefined>;
function ensureGitRepo(dir: string, runner?: CommandRunner): Promise<void>;
function cloneRepo(remoteUrl: string, targetDir: string, runner?: CommandRunner): Promise<void>;
function pullFastForward(repoRoot: string, runner?: CommandRunner): Promise<{ updated: boolean }>;
function isRepoDirtyOrUnpushed(repoRoot: string, runner?: CommandRunner): Promise<RepoDirtyStatus>;
function invalidateTimestampCache(pathOrRepoPrefix?: string): void;
function gitRevParse(repoRoot: string, ref: string, runner?: CommandRunner): Promise<string | undefined>;
function gitShow(repoRoot: string, ref: string, repoRelPath: string, runner?: CommandRunner): Promise<string | undefined>;
function gitLsTree(repoRoot: string, ref: string, opts?: { dirPath?: string; recursive?: boolean; runner?: CommandRunner }): Promise<string[]>;
function fileTimestamps(repoRoot: string, relPath: string, runner?: CommandRunner): Promise<FileTimestamps>;
```

## Implementation

- `timestampCache` keys entries by `<repoRoot>\0<headSha>\0<relPath>` so branch switches or new commits never serve stale timestamps, and `invalidateTimestampCache(prefix)` clears cached entries immediately after mutations.

## References

- [Core Overview](index.md)
- [`history.ts`](history.md)
- Source: `libs/diffwiki-core/src/git.ts`
