# `worktrees.ts`: software architecture

## Overview

`libs/diffwiki-core/src/worktrees.ts` manages internal linked Git worktrees under `~/.diffwiki/wikis/<slug>/worktrees/<branch-slug>`. Isolating `learning/<topic>`, `--pr`, and `--branch` operations in managed worktrees ensures Diffwiki never switches branches or disturbs dirty edits in the user's primary wiki checkout.

## Requirement

### Functional

- Create or reuse a linked Git worktree for any target branch under `wikis/<slug>/worktrees/<branch-slug>`.
- Sync the worktree cleanly to remote/local branch tip (or cut from `origin/<baseBranch>` when new).
- Prune managed worktree directories and Git worktree metadata when branches close (`pruneManagedWorktree`).
- Identify internal managed worktrees (`isManagedWorktreePath`) so `wikis.ts` allows internal operations while still rejecting external user-created worktrees.

### Non-Functional

- Isolation: never mutate or check out branches in `entry.repoRoot` when writing to `learning/*` or reconciling published pages.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  LPR["learning-pr.ts"] --> WT["worktrees.ts"]
  Pub["publish.ts"] --> WT
  Wikis["wikis.ts (isManagedWorktreePath)"] --> WT
  CLI["apps/diffwiki cmd/draft.ts (draft edit)"] --> WT

  WT --> Git["@diffwiki/tsutils/server/gitx"]
  WT --> Forge["forge.ts (CommandRunner)"]
  WT --> Paths["store/ (wikiWorktreeDir)"]
```

### Data and Control Flow

```mermaid
flowchart TD
  Ensure["ensureManagedWorktree(entry, branch)"] --> Exists{"Worktree dir exists?"}
  Exists -->|"yes"| Reuse["Verify branch & reuse worktree path"]
  Exists -->|"no"| Create["git worktree add -B <branch> <worktreeDir> <startRef>"]
  Reuse --> Ready["Return worktree path"]
  Create --> Ready
```

### Interfaces and Contracts

```ts
import { ensureManagedWorktree, isManagedWorktreePath, pruneManagedWorktree } from 'diffwiki-core';

const wtDir = await ensureManagedWorktree(entry, 'learning/recipes', { baseBranch: 'main' });
const internal = isManagedWorktreePath(wtDir); // true
await pruneManagedWorktree(entry, 'learning/recipes');
```

```ts
interface EnsureWorktreeOptions {
  baseBranch?: string;
  fetch?: boolean;
  runner?: CommandRunner;
}

interface PruneWorktreeOptions {
  runner?: CommandRunner;
}

function isManagedWorktreePath(targetDir: string, home?: string): boolean;
function ensureManagedWorktree(entry: WikiEntry, branch: string, opts?: EnsureWorktreeOptions): Promise<string>;
function pruneManagedWorktree(entry: WikiEntry, branch: string, opts?: PruneWorktreeOptions): Promise<void>;
```

## Implementation

- Branch names such as `learning/recipes` are normalized into filesystem-safe directory slugs under `wikis/<slug>/worktrees/`.

## References

- [Core Overview](index.md)
- [`learning-pr.ts`](learning-pr.md)
- [`publish.ts`](publish.md)
- Source: `libs/diffwiki-core/src/worktrees.ts`
