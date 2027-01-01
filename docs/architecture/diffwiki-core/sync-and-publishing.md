# `diffwiki-core` — Sync, Worktrees, Learning PRs & Publishing: software architecture

## Overview

This subsystem powers Git-native team collaboration (`ADR-0001`): personal draft sync on `user/<username>`, isolated managed linked worktrees, append-only rolling `learning/<topic>` pull requests, single-page `publish/<slug>` extraction with post-publish reconciliation, and forge abstraction (`ForgeAdapter` / `GitHubForge`).

## Requirement

### Functional

- Sync personal branches (`user/<username>`) with `origin/user/<username>` via rebase and `--force-with-lease` without opening pull requests unless explicitly requested (`--pr` or `--merge`).
- Resolve mutually exclusive `DraftSelector` targets (`personal`, `learning`, `pr`, `branch`) and reject ambiguous publishes when multiple drafts modify the same slug without an explicit selector.
- Isolate all non-default branch writes (`learning/<topic>`, `--pr`, `--branch`) inside managed linked worktrees under `~/.diffwiki/wikis/<slug>/worktrees/` so the user's primary checkout is never switched or dirtied.
- Protect concurrent draft writes with `baseSha` optimistic concurrency checks (`DraftConflictError`) and append commits to rolling `learning/<topic>` PRs without force-pushing human commits.
- Publish a single article directory (`<slug>/` including `.meta/records/` and `.meta/artifacts/`) onto `publish/<slug>` via `GIT_INDEX_FILE` + `git commit-tree`, warn on links to unpublished drafts, squash-merge when allowed, and reconcile overlapping `learning/*` PRs and the caller's personal branch.
- Discard or delete draft articles from a draft branch and auto-close the associated pull request when no diffs remain against `main`.

### Non-Functional

- Safety: never force-push `learning/**` branches and never remotely mutate another contributor's `user/<other>` branch.
- Concurrency: reject stale writes when remote head moves past `baseSha`; serialize single-page publish commits using temporary index files rather than mutating the working tree.
- Extensibility: isolate all GitHub CLI/API calls behind `ForgeAdapter` and injectable `CommandRunner` so unit/integration tests and hosted integrations (such as Difflab GitHub App tokens) swap adapters cleanly.

## Design

### Components and Responsibilities

```mermaid
flowchart TD
  Publish["publish.ts<br/>publishPage"] --> Learning["learning-pr.ts<br/>resolveDraftRef, listDrafts, writeDraftArticle, pushLearningTopic, discardDraftArticle"]
  Publish --> Worktrees["worktrees.ts<br/>ensureManagedWorktree, pruneManagedWorktree"]
  Publish --> Forge["forge.ts<br/>ForgeAdapter, GitHubForge"]
  Publish --> Git["git.ts<br/>gitShow, gitRevParse, gitLsTree"]
  Publish --> Render["render.ts<br/>extractArticleLinks (broken-link check)"]
  Publish --> Project["project.ts<br/>readProtectedProjectConfig"]

  Sync["sync.ts<br/>linkWiki, pullWiki, pushWiki, syncWiki, wikiSyncStatus, *AllWikis"] --> Learning
  Sync --> Forge
  Sync --> Git
  Sync --> Wikis["wikis.ts<br/>assertWikiWritable"]

  Learning --> Worktrees
  Learning --> Forge
  Learning --> Git
  Learning --> Meta["meta.ts<br/>ensureArticleMeta"]
  Learning --> Frontmatter["frontmatter.ts"]
  Learning --> Wikis
```

- `forge.ts`: defines `ForgeAdapter` (`canPush`, `findOpenChangeRequest`, `listOpenChangeRequests`, `createChangeRequest`, `updateChangeRequest`, `closeChangeRequest`, `squashMergeChangeRequest`, `ensureFork`) and `GitHubForge` (backed by `gh` CLI).
- `worktrees.ts`: creates, reuses, and prunes internal linked worktrees under `~/.diffwiki/wikis/<slug>/worktrees/<branch-slug>` without colliding with user worktree guards.
- `learning-pr.ts`: implements `DraftSelector` resolution, draft listing with cross-branch overlap detection, `baseSha`-guarded draft writes, fast-forward-safe rolling `learning/<topic>` pushes with `Diffwiki-Source` / `Diffwiki-Session` commit trailers, and discard/auto-close flows.
- `publish.ts`: constructs a clean single-page tree on `origin/<defaultBranch>` using a temporary `GIT_INDEX_FILE` + `git commit-tree`, checks for broken links to unpublished drafts, opens/merges `publish/<slug>`, reconciles all open `learning/*` PRs via forward merge + checkout of `<slug>/` from `origin/main` (closing empty PRs), and rebases the caller's personal branch.
- `sync.ts`: handles `link`, `pull`, `push`, `sync`, and `status` for single wikis and batch operations across all remembered remote wikis, maintaining `SYNC_GITIGNORE_ENTRIES` (`**/.meta/local/`, `**/.meta/attachments/`).

### Data and Control Flow

#### Single-Page Publish and Post-Publish Reconciliation (`publish.ts`)

```mermaid
sequenceDiagram
  participant Caller as CLI / DraftService
  participant Pub as publish.ts (publishPage)
  participant Git as Git (GIT_INDEX_FILE + commit-tree)
  participant Forge as ForgeAdapter
  participant Rec as Reconciler (worktrees.ts)

  Caller->>Pub: publishPage(wiki, slug, { selector })
  Pub->>Pub: resolveDraftRef + check ambiguity + check broken links
  Pub->>Git: Read <slug>/ from source ref into temp index on origin/main
  Git-->>Pub: Commit SHA for publish/<slug> (strips status: draft)
  Pub->>Forge: Push publish/<slug> & createChangeRequest()
  alt Rules allow merge
    Pub->>Forge: squashMergeChangeRequest()
    Pub->>Git: Fetch updated origin/main
    loop Each open learning/* PR touching <slug>
      Pub->>Rec: ensureManagedWorktree(learning/<topic>)
      Rec->>Git: Merge origin/main, restore <slug>/ from origin/main
      alt Diff vs origin/main is empty
        Pub->>Forge: closeChangeRequest(deleteBranch: true)
      else Other topic edits remain
        Rec->>Git: Push fast-forward reconciliation commit
      end
    end
    Pub->>Git: Rebase caller user/<username> onto origin/main
    Pub-->>Caller: { status: 'published', reconciledLearningBranches, rebasedPersonalBranch }
  else Review required
    Pub-->>Caller: { status: 'pending-review', prNumber, prUrl }
  end
```

#### Rolling `learning/<topic>` Push (`learning-pr.ts`)

```mermaid
flowchart LR
  Start["writeDraftArticle / pushLearningTopic"] --> WT["ensureManagedWorktree(learning/<topic>)"]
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

#### Usage & Core Types

```ts
import {
  listDrafts,
  publishPage,
  pushLearningTopic,
  writeDraftArticle,
  type DraftSelector,
  type PublishPageResult,
} from 'diffwiki-core';

const selector: DraftSelector = { scope: 'learning', topic: 'recipes' };
const saved = await writeDraftArticle('eng', 'recipes/setup', {
  selector,
  body: '# Setup\n\nPin Node 24 in mise.toml.\n',
  baseSha: '1111111111111111111111111111111111111111',
  sessionId: 'ses-123',
  source: 'local',
});

const drafts = await listDrafts('eng', { fetch: true });
const published: PublishPageResult = await publishPage('eng', 'recipes/setup', {
  selector: { scope: 'pr', prNumber: saved.prNumber! },
});
```

```ts
type DraftSelector =
  | { scope: 'personal' }
  | { scope: 'learning'; topic: string }
  | { scope: 'pr'; prNumber: number }
  | { scope: 'branch'; branch: string };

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

interface DraftListResult {
  wiki: string;
  baseBranch: string;
  personal: { branch: string; ahead: number; behind: number; changedSlugs: string[]; outOfDate: boolean };
  learning: Array<{ topic: string; branch: string; prNumber?: number; prUrl?: string; conflictFree?: boolean; changedSlugs: string[] }>;
  overlaps: Array<{ slug: string; branches: string[] }>;
}
```

#### `learning-pr.ts` & `worktrees.ts`

| Export | Signature | Runtime | Usage |
| --- | --- | --- | --- |
| `resolveDraftRef` | `(wiki: string, selector?: DraftSelector, opts?: ResolveDraftRefOptions) => Promise<ResolvedDraftRef>` | Node | Map `personal` \| `learning` \| `pr` \| `branch` selector to concrete branch, ref, and PR metadata |
| `listDrafts` | `(wiki: string, opts?: ListDraftsOptions) => Promise<DraftListResult>` | Node | List personal drafts (`ahead`/`behind`/`outOfDate`), open `learning/*` PRs, and slug overlaps |
| `writeDraftArticle` | `(wiki: string, slug: string, opts: WriteDraftArticleOptions) => Promise<WriteDraftArticleResult>` | Node | Write `<slug>/index.md` on a draft branch with `baseSha` conflict guard and optional push/PR upsert |
| `pushLearningTopic` | `(wiki: string, opts: PushLearningTopicOptions) => Promise<LearningPushResult>` | Node | Fast-forward-safe push of selected paths to `learning/<topic>` with trailers and rolling PR upsert |
| `discardDraftArticle` | `(wiki: string, slug: string, opts?: DiscardDraftArticleOptions) => Promise<DiscardResult>` | Node | Revert or delete `<slug>/` on a draft branch and auto-close PR if diff vs `main` is empty |
| `ensureManagedWorktree` | `(entry: WikiEntry, branch: string, opts?: EnsureWorktreeOptions) => Promise<string>` | Node | Create or reuse an isolated linked worktree under `wikis/<slug>/worktrees/` |
| `pruneManagedWorktree` | `(entry: WikiEntry, branch: string, opts?: PruneWorktreeOptions) => Promise<void>` | Node | Remove a managed worktree directory and prune Git metadata |
| `isManagedWorktreePath` | `(targetDir: string, home?: string) => boolean` | Node | Distinguish internal Diffwiki worktrees from user-created worktrees |

#### `publish.ts`, `sync.ts`, `forge.ts`

| Export | Signature | Runtime | Usage |
| --- | --- | --- | --- |
| `publishPage` | `(wiki: string, slug: string, opts?: PublishPageOptions) => Promise<PublishPageResult>` | Node | Extract `<slug>/` onto `publish/<slug>`, merge or return `pending-review`, and reconcile drafts |
| `linkWiki` | `(wiki?: string, opts?: LinkOptions) => Promise<LinkResult>` | Node | Attach GitHub remote and initialize `user/<username>` branch |
| `pullWiki` / `pullAllWikis` | `(wiki?: string, opts?: PullOptions) => Promise<PullResult \| BatchPullResult>` | Node | Fetch and rebase personal branches (or fast-forward read-only wikis) |
| `pushWiki` / `pushAllWikis` | `(wiki?: string, opts?: PushOptions) => Promise<PushResult \| BatchPushResult>` | Node | Push `user/<username>` to `origin/user/<username>` (PR opt-in via `openPr` / `merge`) |
| `syncWiki` / `syncAllWikis` | `(wiki?: string, opts?: SyncOptions) => Promise<SyncResult \| BatchSyncResult>` | Node | Run pull then push across one or all remote wikis |
| `wikiSyncStatus` / `allWikisSyncStatus` | `(wiki?: string, opts?: SyncStatusOptions) => Promise<SyncStatusResult \| SyncStatusResult[]>` | Node | Report branch ahead/behind, dirty/draft counts, open PRs, learning PRs, and overlaps |
| `resolveForge` / `GitHubForge` | `(remoteUrl: string, opts?) => ForgeAdapter` | Node | Resolve forge adapter from remote URL (`gh` CLI implementation) |

## Implementation

### Key Invariants

- **Status normalization on publish:** `publishPage()` removes `status: draft` from `<slug>/index.md` frontmatter inside the synthetic `publish/<slug>` commit tree so published articles on `main` never carry draft status.
- **No cross-user branch mutation:** Post-publish reconciliation rebases only the active caller's `user/<username>` branch; other users' branches stay untouched and surface `outOfDate: true` in `listDrafts()`.
- **Cache invalidation:** `writeDraftArticle()`, `discardDraftArticle()`, and `publishPage()` leave cache invalidation hooks (`invalidateTimestampCache()`, `invalidateHistoryCache()`) ready for app-layer services (`DraftService`) to clear caches immediately after commit.

## References

- [ADR-0001: Git-native sync & publishing](../../../adr/0001-git-sync-and-publishing/ADR.md)
- [User Guide: Sync, Drafts & Publishing](../../user-guide/sync-and-publishing.md)
- Source: `libs/diffwiki-core/src/{sync,learning-pr,publish,worktrees,forge}.ts`
