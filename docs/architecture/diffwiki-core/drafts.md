# `drafts.ts`: software architecture

## Overview

`libs/diffwiki-core/src/drafts.ts` provides `CoreDraftService` (`defineService()`) and owns draft targeting (`DraftSelector`), cross-branch draft listing with overlap detection, optimistic-concurrency draft writes (`baseSha`), append-only rolling `learning/<topic>` PR pushes with `Diffwiki-Source`/`Diffwiki-Session` trailers, and draft discard/deletion with automatic empty-PR closing.

## Requirement

### Functional

- Resolve `DraftSelector` (`personal`, `learning`, `pr`, `branch`) deterministically to branch name, ref, and optional PR metadata.
- List personal drafts (`ahead`, `behind`, `outOfDate`, `changedSlugs`), open `learning/*` PRs, and cross-branch slug overlaps (`overlaps`).
- Reject stale draft writes when the target branch HEAD has moved past `baseSha` (`DraftConflictError`, mapped to HTTP 409).
- Append commits to `learning/<topic>` inside an isolated managed worktree and never force-push shared history; if a human pushed concurrently, fetch and rebase only the new local commit before fast-forward pushing.
- Revert or delete `<slug>/` on a draft branch (`discardDraftArticle`) and automatically close the PR (and delete its branch) when zero diffs remain against `main`.

### Non-Functional

- Safety: preserve human commits on `learning/<topic>` unconditionally; enforce `assertWikiWritable()` before any write.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  Callers["CLI cmd/draft.ts & cmd/sync.ts / apps/wiki DraftService / publish.ts / sync.ts"] --> LPR["drafts.ts (CoreDraftService)"]
  LPR --> WT["worktrees.ts"]
  LPR --> Forge["forge.ts"]
  LPR --> Git["@diffwiki/tsutils/server/gitx"]
  LPR --> Meta["meta.ts"]
  LPR --> Config["config/ (readConfig, readProtectedProjectConfig)"]
  LPR --> Wikis["wikis.ts"]
  LPR --> FM["frontmatter.ts"]
```

### Data and Control Flow

```mermaid
flowchart LR
  Start["writeDraftArticle / pushLearningTopic"] --> WT["worktrees.ts: ensureManagedWorktree(learning/<topic>)"]
  WT --> BaseCheck{"baseSha matches remote?"}
  BaseCheck -->|"no"| Conflict["Throw DraftConflictError (HTTP 409)"]
  BaseCheck -->|"yes"| Commit["Write <slug>/index.md + commit with Diffwiki trailers"]
  Commit --> Push["git push origin learning/<topic>"]
  Push -->|"fast-forward ok"| PR["Find or create rolling PR -> main"]
  Push -->|"non-ff (human pushed)"| FetchRebase["Fetch remote & rebase ONLY local commit onto remote tip"]
  FetchRebase --> Retry["Fast-forward push (never --force)"]
  Retry --> PR
```

### Interfaces and Contracts

```ts
import { discardDraftArticle, listDrafts, pushLearningTopic, resolveDraftRef, writeDraftArticle, type DraftSelector } from 'diffwiki-core';

const selector: DraftSelector = { scope: 'learning', topic: 'recipes' };
const resolved = await resolveDraftRef('eng', selector);
const saved = await writeDraftArticle('eng', 'recipes/setup', {
  selector,
  body: '# Setup\n\nUpdated guidance.\n',
  baseSha: '1111111111111111111111111111111111111111',
  sessionId: 'ses-123',
  source: 'local',
});
const drafts = await listDrafts('eng', { fetch: true });
await pushLearningTopic('eng', { topic: 'recipes', paths: ['recipes/setup'], message: 'docs(recipes): update' });
await discardDraftArticle('eng', 'recipes/setup', { selector });
```

#### Core Types & Functions

```ts
type DraftSelector =
  | { scope: 'personal' }
  | { scope: 'learning'; topic: string }
  | { scope: 'pr'; prNumber: number }
  | { scope: 'branch'; branch: string };

interface DraftListResult {
  wiki: string;
  baseBranch: string;
  personal: DraftBranchInfo;
  learning: LearningPrInfo[];
  overlaps: OverlapInfo[];
}

function resolveDraftRef(wiki: string, selector?: DraftSelector, opts?: ResolveDraftRefOptions): Promise<ResolvedDraftRef>;
function listDrafts(wiki: string, opts?: ListDraftsOptions): Promise<DraftListResult>;
function writeDraftArticle(wiki: string, slug: string, opts: WriteDraftArticleOptions): Promise<WriteDraftArticleResult>;
function pushLearningTopic(wiki: string, opts: PushLearningTopicOptions): Promise<LearningPushResult>;
function discardDraftArticle(wiki: string, slug: string, opts?: DiscardDraftArticleOptions): Promise<DiscardResult>;
```

## Implementation

- Helper functions keep every function in `drafts.ts` within ESLint cyclomatic complexity `<= 15`.

## References

- [Core Overview](index.md)
- [`worktrees.ts`](worktrees.md)
- [`publish.ts`](publish.md)
- Source: `libs/diffwiki-core/src/drafts.ts`
