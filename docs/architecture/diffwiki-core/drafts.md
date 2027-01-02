# `drafts/`: software architecture

## Overview

`libs/diffwiki-core/src/drafts/` provides `CoreDraftService` (`defineService()`) and owns the full draft-to-publish lifecycle: draft targeting (`DraftSelector`), cross-branch draft listing with overlap detection, optimistic-concurrency draft writes (`baseSha`), append-only rolling `learning/<topic>` PR pushes with `Diffwiki-Source`/`Diffwiki-Session` trailers, isolated managed linked worktrees (`worktrees.ts`), draft discard/deletion with automatic empty-PR closing, and single-page publishing (`publish.ts`) with post-publish reconciliation.

## Requirement

### Functional

- Resolve `DraftSelector` (`personal`, `learning`, `pr`, `branch`) deterministically to branch name, ref, and optional PR metadata.
- List personal drafts (`ahead`, `behind`, `outOfDate`, `changedSlugs`), open `learning/*` PRs, and cross-branch slug overlaps (`overlaps`).
- Reject stale draft writes when the target branch HEAD has moved past `baseSha` (`DraftConflictError`, mapped to HTTP 409).
- Isolate `learning/<topic>`, `--pr`, and `--branch` operations inside managed linked Git worktrees (`~/.diffwiki/wikis/<slug>/worktrees/<branch-slug>`) without switching branches or disturbing dirty edits in the user's primary checkout, while exposing `isManagedWorktreePath()` so `wikis.ts` allows internal worktrees while rejecting external ones.
- Append commits to `learning/<topic>` without force-pushing shared history; if a contributor pushed concurrently, fetch and rebase only the new local commit before fast-forward pushing.
- Revert or delete `<slug>/` on a draft branch (`discardDraftArticle`) and automatically close the PR (and delete its branch) when zero diffs remain against `main`.
- Publish exactly one `<slug>/` directory (`<slug>/index.md`, `<slug>/.meta/records/`, `<slug>/.meta/artifacts/`) onto a clean `publish/<slug>` branch off `origin/<defaultBranch>` using a temporary `GIT_INDEX_FILE` + `git commit-tree`, stripping `status: draft`, warning on links to unpublished drafts (`brokenLinkWarnings`), and throwing `AmbiguousDraftError` when overlapping drafts exist without an explicit selector.
- After squash-merging `publish/<slug>` (or returning `status: 'pending-review'` when branch rules require review), reconcile every affected open `learning/*` PR and rebase only the caller's `user/<username>` branch.

### Non-Functional

- Safety: preserve human commits on `learning/<topic>` unconditionally; enforce `assertWikiWritable()` before any write or publish.
- Isolation: never mutate another contributor's `user/<other>` branch remotely; leave it untouched so it surfaces `outOfDate: true` in `listDrafts()`.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  Callers["CLI cmd/draft.ts & cmd/sync.ts / apps/wiki DraftService / sync.ts / wikis.ts"] --> Svc["drafts/service.ts (CoreDraftService)"]
  Svc --> Drafts["drafts/drafts.ts"]
  Svc --> Pub["drafts/publish.ts"]
  Drafts --> WT["drafts/worktrees.ts"]
  Pub --> Drafts
  Pub --> WT
  Drafts --> Forge["forge.ts"]
  Pub --> Forge
  WT --> Forge
  Drafts --> Git["@diffwiki/tsutils/server/gitx"]
  Pub --> Git
  WT --> Git
  Drafts --> Meta["meta.ts"]
  Pub --> Render["render.ts (extractArticleLinks)"]
  Drafts --> Config["config/"]
  Pub --> Config
  WT --> Store["store/ (wikiWorktreeDir)"]
  Drafts --> Wikis["wikis.ts"]
  Pub --> Wikis
  Drafts --> FM["frontmatter.ts"]
  Pub --> FM
```

### Data and Control Flow

#### Draft Write & Rolling Learning PR Push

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

#### Single-Page Publish & Reconciliation

```mermaid
sequenceDiagram
  participant Caller as CLI / DraftService
  participant Pub as drafts/publish.ts (publishPage)
  participant Git as Git (GIT_INDEX_FILE + commit-tree)
  participant Forge as ForgeAdapter
  participant WT as drafts/worktrees.ts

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
import {
  CoreDraftService,
  discardDraftArticle,
  ensureManagedWorktree,
  isManagedWorktreePath,
  listDrafts,
  pruneManagedWorktree,
  publishPage,
  pushLearningTopic,
  resolveDraftRef,
  writeDraftArticle,
  type DraftSelector,
  type PublishPageResult,
} from 'diffwiki-core';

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
const published: PublishPageResult = await publishPage('eng', 'recipes/setup', {
  selector: { scope: 'pr', prNumber: 42 },
  message: 'docs(setup): publish setup recipe',
});
await discardDraftArticle('eng', 'recipes/setup', { selector });
```

#### Draft Operations (`drafts/drafts.ts`)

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

#### Single-Page Publishing (`drafts/publish.ts`)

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

#### Managed Worktrees (`drafts/worktrees.ts`)

```ts
interface EnsureWorktreeOptions {
  baseRef?: string;
  runner?: CommandRunner;
}

interface PruneWorktreeOptions {
  runner?: CommandRunner;
}

function isManagedWorktreePath(targetDir: string, home?: string): boolean;
function ensureManagedWorktree(
  entry: Pick<WikiEntry, 'slug' | 'repoRoot' | 'source'>,
  branch: string,
  opts?: EnsureWorktreeOptions,
): Promise<string>;
function pruneManagedWorktree(
  entry: Pick<WikiEntry, 'slug' | 'repoRoot'>,
  branch: string,
  opts?: PruneWorktreeOptions,
): Promise<void>;
```

#### Service (`drafts/service.ts`)

```ts
interface CoreDraftServiceDeps extends BaseServiceDeps {
  readonly user: UserServiceApi;
  readonly runner: CommandRunner;
  readonly forge?: ForgeAdapter;
}

type CoreDraftServiceApi = ServiceInstance<typeof CoreDraftService>;
```

## Implementation

- Local-only wikis without a remote forge fast-forward local `main` directly from the single-page synthetic commit and still run local personal-branch rebase reconciliation.
- Branch names such as `learning/recipes` are normalized into filesystem-safe directory slugs under `wikis/<slug>/worktrees/`.
- Helper functions keep every function in `drafts/` within ESLint cyclomatic complexity `<= 15`.

## References

- [Core Overview](index.md)
- [`sync.ts`](sync.md)
- [`forge.ts`](forge.md)
- Source: `libs/diffwiki-core/src/drafts/`
