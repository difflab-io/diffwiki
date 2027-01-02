# `publish.ts`: software architecture

## Overview

`libs/diffwiki-core/src/publish.ts` implements single-page publishing (`publishPage`): extracting exactly one `<slug>/` directory (including `<slug>/index.md`, `<slug>/.meta/records/`, and `<slug>/.meta/artifacts/`) onto a clean `publish/<slug>` branch off `origin/main` using a temporary `GIT_INDEX_FILE` + `git commit-tree`, warning on links to unpublished drafts, opening/merging the PR, and reconciling all affected `learning/*` PRs and the caller's `user/<username>` branch.

## Requirement

### Functional

- Disambiguate overlapping drafts across `learning/*` PRs and `user/<username>`, throwing `AmbiguousDraftError` when multiple branches edit `<slug>` without an explicit `DraftSelector`.
- Build a single-page commit directly on `origin/<defaultBranch>` without switching the working tree, stripping `status: draft` from `<slug>/index.md` frontmatter.
- Warn when the published article links to unpublished draft pages (`brokenLinkWarnings`).
- Squash-merge `publish/<slug>` when branch rules allow, or return `status: 'pending-review'` with the PR URL when approving reviews are required.
- After merge, reconcile every open `learning/*` PR touching `<slug>` (forward-merging `origin/main` and restoring `<slug>/` from `origin/main`, closing the PR if empty) and rebase only the caller's `user/<username>` branch.

### Non-Functional

- Isolation: never remotely modify another contributor's `user/<other>` branch; leave it untouched so it surfaces `outOfDate: true` in `listDrafts()`.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  Callers["CLI cmd/draft.ts / apps/wiki DraftService"] --> Pub["publish.ts (publishPage)"]
  Pub --> LPR["learning-pr.ts"]
  Pub --> WT["worktrees.ts"]
  Pub --> Forge["forge.ts"]
  Pub --> Git["@diffwiki/tsutils/server/gitx"]
  Pub --> Render["render.ts (extractArticleLinks)"]
  Pub --> Config["config/ (readProtectedProjectConfig)"]
  Pub --> Wikis["wikis.ts"]
  Pub --> FM["frontmatter.ts"]
```

### Data and Control Flow

```mermaid
sequenceDiagram
  participant Caller as CLI / DraftService
  participant Pub as publish.ts (publishPage)
  participant Git as Git (GIT_INDEX_FILE + commit-tree)
  participant Forge as ForgeAdapter
  participant WT as worktrees.ts

  Caller->>Pub: publishPage(wiki, slug, { selector })
  Pub->>Pub: resolveDraftRef + ambiguity check + extractArticleLinks()
  Pub->>Git: Populate temp index from origin/main + <slug>/ from source ref
  Git-->>Pub: Commit SHA for publish/<slug> (status: draft removed)
  Pub->>Forge: Push publish/<slug> & createChangeRequest()
  alt Rules allow merge
    Pub->>Forge: squashMergeChangeRequest()
    Pub->>Git: Fetch updated origin/main
    loop Each open learning/* PR touching <slug>
      Pub->>WT: ensureManagedWorktree(learning/<topic>)
      WT->>Git: Merge origin/main, restore <slug>/ from origin/main
      alt Diff vs origin/main is empty
        Pub->>Forge: closeChangeRequest(deleteBranch: true)
      else Other topic edits remain
        WT->>Git: Push fast-forward reconciliation commit
      end
    end
    Pub->>Git: Rebase caller user/<username> onto origin/main
    Pub-->>Caller: PublishPageResult (status: 'published')
  else Review required
    Pub-->>Caller: PublishPageResult (status: 'pending-review')
  end
```

### Interfaces and Contracts

```ts
import { publishPage, type PublishPageResult } from 'diffwiki-core';

const result: PublishPageResult = await publishPage('eng', 'recipes/setup', {
  selector: { scope: 'pr', prNumber: 42 },
  message: 'docs(setup): publish setup recipe',
});
```

```ts
interface PublishPageOptions {
  selector?: DraftSelector;
  message?: string;
  actor?: string;
  forge?: ForgeAdapter;
  runner?: CommandRunner;
}

interface PublishPageResult {
  wiki: string;
  slug: string;
  sourceBranch: string;
  prNumber?: number;
  prUrl?: string;
  status: 'published' | 'pending-review';
  reconciledLearningBranches: string[];
  rebasedPersonalBranch: boolean;
  brokenLinkWarnings: string[];
}

function publishPage(wiki: string, slug: string, opts?: PublishPageOptions): Promise<PublishPageResult>;
```

## Implementation

- Local-only wikis without a remote forge fast-forward local `main` directly from the single-page synthetic commit and still run local personal-branch rebase reconciliation.

## References

- [Core Overview](index.md)
- [`learning-pr.ts`](learning-pr.md)
- [`worktrees.ts`](worktrees.md)
- Source: `libs/diffwiki-core/src/publish.ts`
