# `history.ts`: software architecture

## Overview

`libs/diffwiki-core/src/history.ts` powers checkout-free page version history and provenance inspection: rename-safe `git log --follow` commit timelines, historical article + `.meta/records/*.md` revision snapshots, uncommitted/draft provenance record reads, and checkout-free binary/text streaming of `<slug>/.meta/artifacts/*`.

## Requirement

### Functional

- Resolve the published ref (`origin/<defaultBranch>` → `<defaultBranch>` → `HEAD`) without switching branches.
- List rename-safe commits (`git log --follow`) across directory moves and flat-to-directory migrations, extracting PR numbers and `.meta/records/` change badges (`A`, `M`, `D`).
- Render historical articles and all colocated `.meta/records/*.md` at any commit SHA with scoped heading IDs (`meta-<recordId>-`), sorted active changed-in-commit → active newest-first → deprecated newest-first.
- Serve Git-tracked `<slug>/.meta/artifacts/*` bytes with MIME detection at any ref or on disk, rejecting traversal and symlinks.
- Support fallback reads of uncommitted disk records and legacy gitignored `.meta/records/` on HEAD only (never leaking into older SHAs).

### Non-Functional

- Performance: memoize immutable SHA revision snapshots in memory with explicit `invalidateHistoryCache()`.
- Security: validate SHAs (`InvalidTargetError`) and enforce realpath containment inside `.meta/artifacts/`.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  Callers["CLI cmd/article.ts / apps/wiki WikiService & DraftService"] --> History["history.ts"]
  History --> Git["@diffwiki/tsutils/server/gitx (gitShow, gitLsTree, gitRevParse)"]
  History --> Render["render.ts (renderArticle)"]
  History --> FM["frontmatter.ts (parseArticle)"]
  History --> Wikis["wikis.ts (findWiki)"]
  History --> Forge["forge.ts (CommandRunner)"]
```

### Data and Control Flow

```mermaid
sequenceDiagram
  participant Caller as CLI / WikiService
  participant Hist as history.ts
  participant Git as tsutils/server/gitx
  participant Render as render.ts

  Caller->>Hist: readPageRevision(wiki, slug, sha)
  Hist->>Hist: Validate SHA + check memo cache
  Hist->>Git: Resolve historicalFile & historicalDir via git log --follow
  Hist->>Git: gitShow(sha, historicalFile) + gitLsTree(sha, historicalDir/.meta/records)
  Hist->>Git: gitShow(sha, each record) + diff-tree status (A/M/D)
  Hist->>Render: renderArticle(record, { metaRecordBaseDir, metaArtifactUrlPrefix, knownMetaRecordIds })
  Render-->>Hist: Rendered HTML + prefixed TOC slugs
  Hist-->>Caller: PageRevisionSnapshot
```

### Interfaces and Contracts

```ts
import {
  invalidateHistoryCache,
  listPageHistory,
  readPageAtRef,
  readPageMetaArtifact,
  readPageMetaRecords,
  readPageRevision,
} from 'diffwiki-core';

const revisions = await listPageHistory('eng', 'recipes/setup', { limit: 25 });
const snap = await readPageRevision('eng', 'recipes/setup', revisions[0].sha);
const meta = await readPageMetaRecords('eng', 'recipes/setup', { ref: 'refs/heads/learning/recipes' });
const png = await readPageMetaArtifact('eng', 'recipes/setup', 'before-after.png', { ref: revisions[0].sha });
const pageAtRef = await readPageAtRef('eng', 'recipes/setup', 'refs/heads/learning/recipes');
invalidateHistoryCache();
```

#### Core Types & Functions

```ts
interface PageRevisionSummary {
  sha: string;
  shortSha: string;
  authorName: string;
  authorEmail: string;
  date: string;
  subject: string;
  prNumber?: number;
  historicalDir: string;
  historicalFile?: string;
  metaChanged: Array<{ path: string; status: 'A' | 'M' | 'D' }>;
}

interface MetaRecordSnapshot {
  id: string;
  path: string;
  kind: string;
  title?: string;
  status: 'active' | 'deprecated';
  capturedAt?: string;
  changeInCommit?: 'A' | 'M' | 'D';
  html: string;
  toc: Array<{ slug: string; text: string; depth: number }>;
}

interface MetaArtifactData {
  bytes: Uint8Array;
  contentType: string;
  filename: string;
}

function invalidateHistoryCache(): void;
function resolvePublishedRef(repoRoot: string, defaultBranch?: string, runner?: CommandRunner): Promise<string | undefined>;
function listPageHistory(wiki: string, slug: string, opts?: ListPageHistoryOptions): Promise<PageRevisionSummary[]>;
function readPageRevision(wiki: string, slug: string, sha: string, opts?: ReadPageRevisionOptions): Promise<PageRevisionSnapshot | null>;
function readPageMetaRecords(wiki: string, slug: string, opts?: ReadPageMetaOptions): Promise<PageMetaRecordsResult>;
function readPageMetaArtifact(wiki: string, slug: string, artifactPath: string, opts?: ReadPageMetaArtifactOptions): Promise<MetaArtifactData | null>;
function readPageAtRef(wiki: string, slug: string, ref: string, opts?: ReadPageAtRefOptions): Promise<PageData | null>;
```

## Implementation

- Record display titles fall back cleanly from frontmatter `title` → humanized template `kind` (`PR learning`, `Session learning`) rather than raw timestamps.

## References

- [Core Overview](index.md)
- [`@diffwiki/tsutils/server/gitx`](../tsutils.md)
- [`render.ts`](render.md)
- Source: `libs/diffwiki-core/src/history.ts`
