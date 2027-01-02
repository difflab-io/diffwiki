# `sync.ts`: software architecture

## Overview

`libs/diffwiki-core/src/sync.ts` implements Git synchronization for single wikis and across all remembered remote wikis: linking to a GitHub remote on `user/<username>`, pulling with configurable rebase conflict resolution (`remote`, `local`, `manual`, `--continue`/`--abort`), pushing personal drafts to `origin/user/<username>` (no PR opened by default unless `--pr`/`--merge`), and inspecting sync status with open learning PRs and slug overlaps.

## Requirement

### Functional

- Sync personal branch `user/<username>` with `origin/user/<username>` via `--force-with-lease` without opening unsolicited pull requests unless `openPr: true` or `merge: true` is requested.
- Support batch `pullAllWikis`, `pushAllWikis`, `syncAllWikis`, and `allWikisSyncStatus` across all remote wikis, cleanly skipping local-only wikis on pull and read-only wikis on batch push (while rejecting explicit push to a read-only wiki with `WikiReadOnlyError`).
- Maintain `SYNC_GITIGNORE_ENTRIES` (`**/.meta/local/`, `**/.meta/attachments/`) so raw captures stay Git-ignored while `.meta/records/`, `.meta/artifacts/`, and `META.md` commit cleanly.
- Surface conflict recovery paths (`SyncConflictError` with `--continue` / `--abort`).

### Non-Functional

- Safety: autostash dirty files before rebasing by default (`autostash: true`) so local edits are never lost.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  CLI["apps/diffwiki cmd/sync.ts"] --> Sync["sync.ts"]
  Sync --> LPR["learning-pr.ts (listDrafts)"]
  Sync --> Forge["forge.ts"]
  Sync --> Git["@diffwiki/tsutils/server/gitx"]
  Sync --> Wikis["wikis.ts (assertWikiWritable)"]
  Sync --> Registry["store/ (registerWiki)"]
  Sync --> FM["frontmatter.ts"]
  Sync --> Config["config/"]
```

### Data and Control Flow

```mermaid
flowchart TD
  Start["syncWiki / pushWiki"] --> Writable{"writable?"}
  Writable -->|"no"| Reject["Skip (batch) or throw WikiReadOnlyError (explicit)"]
  Writable -->|"yes"| EnsureIgnore["Ensure SYNC_GITIGNORE_ENTRIES in .gitignore"]
  EnsureIgnore --> Stage["Commit local changes on user/<username>"]
  Stage --> Push["git push --force-with-lease origin user/<username>"]
  Push --> OpenPr{"openPr or merge?"}
  OpenPr -->|"no"| Done["Return PushResult (no PR)"]
  OpenPr -->|"yes"| ForgePR["ForgeAdapter: create/update PR (optional squash-merge)"]
  ForgePR --> Done
```

### Interfaces and Contracts

```ts
import { linkWiki, pullAllWikis, pushWiki, syncAllWikis, wikiSyncStatus } from 'diffwiki-core';

await linkWiki('personal', { repo: 'acme/notes', user: 'alice' });
const pulled = await pullAllWikis({ prefer: 'remote' });
const pushed = await pushWiki('personal'); // pushes user/alice only, no PR
const synced = await syncAllWikis();
const status = await wikiSyncStatus('personal', { fetch: true });
```

#### Core Types & Functions

```ts
type RebasePreference = 'remote' | 'local' | 'manual';

const SYNC_GITIGNORE_ENTRIES: readonly string[];

function linkWiki(wiki?: string, opts?: LinkOptions): Promise<LinkResult>;
function pullWiki(wiki?: string, opts?: PullOptions): Promise<PullResult>;
function pullAllWikis(opts?: PullOptions): Promise<BatchPullResult>;
function pushWiki(wiki?: string, opts?: PushOptions): Promise<PushResult>;
function pushAllWikis(opts?: PushOptions): Promise<BatchPushResult>;
function syncWiki(wiki?: string, opts?: SyncOptions): Promise<SyncResult>;
function syncAllWikis(opts?: SyncOptions): Promise<BatchSyncResult>;
function wikiSyncStatus(wiki?: string, opts?: SyncStatusOptions): Promise<SyncStatusResult>;
function allWikisSyncStatus(opts?: SyncStatusOptions): Promise<SyncStatusResult[]>;
```

## Implementation

- When `openPr: true` is passed without `includeDrafts: true`, articles marked `status: draft` are excluded from the PR commit and reported in `excludedDrafts`.

## References

- [Core Overview](index.md)
- [`learning-pr.ts`](learning-pr.md)
- [`publish.ts`](publish.md)
- Source: `libs/diffwiki-core/src/sync.ts`
