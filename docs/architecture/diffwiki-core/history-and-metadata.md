# `diffwiki-core` — History, Checkout-Free Git & Provenance Metadata: software architecture

## Overview

This subsystem powers checkout-free Git inspection (`git.ts`, `history.ts`), colocated `.meta/` provenance record management (`meta.ts`), and bundled/user template lifecycle (`templates.ts`). It lets CLI and web consumers inspect published pages, rename-safe commit history, historical `.meta/records/*.md`, and Git-tracked `.meta/artifacts/*` binaries at any commit SHA or branch ref without mutating the user's working tree.

## Requirement

### Functional

- List rename-safe page commit history (`git log --follow`), capturing PR numbers, historical pre-rename paths, and per-commit `.meta/records/` change badges (`A`, `M`, `D`).
- Read `<slug>/index.md`, rendered HTML, nested TOC, historical `.meta/records/*.md` snapshots, and `.meta/artifacts/*` bytes at any commit SHA or Git ref without touching the working checkout.
- Split colocated `.meta/` into Git-tracked learning records (`META.md`, `records/YYYYMMDD-<slug>.md`, `artifacts/`) and Git-ignored local captures (`local/records/`, `attachments/`).
- Support immutable record deprecation (`deprecateMetaRecord`) that updates frontmatter only (`status: deprecated`, `deprecated_at`, `deprecated_reason`, `superseded_by`), preserves body bytes verbatim, and separates deprecated entries in `META.md`.
- Seed, detect drift on, and refresh bundled article and `category: meta` templates without overwriting user customizations.

### Non-Functional

- Isolation: reject path traversal, null bytes, invalid SHAs, and symlink escapes across `.meta/` record and artifact reads.
- Performance: memoize immutable SHA revision snapshots and SHA/ref-keyed file timestamps in memory with explicit invalidation (`invalidateHistoryCache()`, `invalidateTimestampCache()`).
- Fidelity: never rewrite or lint prose inside `.meta/` records so verbatim quotes, code diffs, and timestamps remain byte-accurate.

## Design

### Components and Responsibilities

```mermaid
flowchart TD
  History["history.ts<br/>listPageHistory, readPageRevision, readPageMetaRecords, readPageMetaArtifact, readPageAtRef"] --> Git["git.ts<br/>gitShow, gitLsTree, gitRevParse, fileTimestamps"]
  History --> Render["render.ts<br/>renderArticle (with metaRecordBaseDir + metaArtifactUrlPrefix)"]
  History --> Frontmatter["frontmatter.ts<br/>parseArticle"]
  History --> Wikis["wikis.ts<br/>findWiki"]

  Meta["meta.ts<br/>initMeta, createMetaRecord, deprecateMetaRecord, reindexMeta"] --> Wikis
  Templates["templates.ts<br/>seedTemplates, refreshTemplates, inspectTemplateDrift, listTemplates"] --> Config["config.ts"]
  Templates --> Frontmatter
  Git --> Forge["forge.ts<br/>CommandRunner"]
```

- `git.ts`: low-level Git wrappers (`gitRevParse`, `gitShow`, `gitLsTree`, `fileTimestamps`, `cloneRepo`, `pullFastForward`, `isLinkedWorktree`, `isRepoDirtyOrUnpushed`) plus a SHA/ref-keyed `timestampCache` cleared via `invalidateTimestampCache()`.
- `history.ts`: resolves the published ref (`origin/<defaultBranch>` → `<defaultBranch>` → `HEAD`), tracks renames including flat-to-directory migrations (`guides/old.md` → `recipes/setup/index.md`), sorts provenance records (active changed-in-commit → active newest-first → deprecated newest-first), falls back to disk for uncommitted drafts and legacy gitignored records, and serves `.meta/artifacts/*` bytes with MIME detection.
- `meta.ts`: routes `TRACKED_META_KINDS` (and custom templates) to `.meta/records/` and `LOCAL_META_KINDS` to `.meta/local/records/`, allocates collision-safe `YYYYMMDD-<slug>.md` files via exclusive `wx` creation, patches frontmatter-only deprecation metadata, and rebuilds `META.md` between marker comments.
- `templates.ts`: seeds and refreshes `~/.diffwiki/templates/` tracked by SHA-256 `assetChecksums` in `config.json` so user-edited templates are preserved.

### Data and Control Flow

#### Checkout-Free Revision & Provenance Read (`history.ts`)

```mermaid
sequenceDiagram
  participant Caller as CLI / WikiService
  participant Hist as history.ts
  participant Git as git.ts (git show / ls-tree / log)
  participant Render as render.ts

  Caller->>Hist: readPageRevision(wiki, slug, sha)
  Hist->>Hist: Validate SHA + check memo cache
  Hist->>Git: Resolve historicalDir at sha via git log --follow
  Hist->>Git: gitShow(sha, historicalFile) + gitLsTree(sha, historicalDir/.meta/records)
  Hist->>Git: gitShow(sha, each record) + diff-tree status (A/M/D)
  Hist->>Render: renderArticle(record, { metaRecordBaseDir, metaArtifactUrlPrefix, knownMetaRecordIds })
  Render-->>Hist: Rendered HTML + prefixed TOC slugs
  Hist-->>Caller: PageRevisionSnapshot { revision, doc, metaRecords }
```

#### Provenance Record Lifecycle (`meta.ts`)

```mermaid
stateDiagram-v2
  [*] --> Active: createMetaRecord() [wx create + reindex META.md]
  Active --> Deprecated: deprecateMetaRecord() [frontmatter patch only; body bytes intact]
  note right of Deprecated: Listed under ## Deprecated in META.md and sorted after active records in /meta
```

### Interfaces and Contracts

#### Usage & Core Types

```ts
import {
  createMetaRecord,
  deprecateMetaRecord,
  listPageHistory,
  readPageMetaArtifact,
  readPageRevision,
  type PageRevisionSnapshot,
} from 'diffwiki-core';

const revisions = await listPageHistory('eng', 'recipes/setup', { limit: 20 });
const snap: PageRevisionSnapshot | null = await readPageRevision('eng', 'recipes/setup', revisions[0].sha);
const png = await readPageMetaArtifact('eng', 'recipes/setup', 'before-after.png', { ref: revisions[0].sha });

const rec = await createMetaRecord(entry, 'recipes/setup', 'pr-learning', '## Summary\n...', {
  title: 'Clarify mise install order',
});
await deprecateMetaRecord(entry, rec.relPath, { reason: 'Superseded by lockfile workflow' });
```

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
```

#### `history.ts` & `git.ts`

| Export | Signature | Runtime | Usage |
| --- | --- | --- | --- |
| `resolvePublishedRef` | `(repoRoot: string, defaultBranch?: string, runner?: CommandRunner) => Promise<string \| undefined>` | Node | Resolve `origin/<defaultBranch>`, `<defaultBranch>`, or `HEAD` |
| `listPageHistory` | `(wiki: string, slug: string, opts?: ListPageHistoryOptions) => Promise<PageRevisionSummary[]>` | Node | Rename-safe commit list (`git log --follow`) with PR numbers and `.meta/` change badges |
| `readPageRevision` | `(wiki: string, slug: string, sha: string, opts?: ReadPageRevisionOptions) => Promise<PageRevisionSnapshot \| null>` | Node | Historical article HTML/markdown + linked `.meta/records/*.md` at `sha` |
| `readPageMetaRecords` | `(wiki: string, slug: string, opts?: ReadPageMetaOptions) => Promise<PageMetaRecordsResult>` | Node | Read rendered provenance records at a ref or from uncommitted disk |
| `readPageMetaArtifact` | `(wiki: string, slug: string, artifactPath: string, opts?: ReadPageMetaArtifactOptions) => Promise<MetaArtifactData \| null>` | Node | Read binary/text bytes + MIME type from `<slug>/.meta/artifacts/` at a ref or on disk |
| `readPageAtRef` | `(wiki: string, slug: string, ref: string, opts?: ReadPageAtRefOptions) => Promise<PageData \| null>` | Node | Checkout-free page render at any Git ref |
| `invalidateHistoryCache` | `() => void` | Node | Clear in-memory revision and history caches |
| `invalidateTimestampCache` | `(pathOrRepoPrefix?: string) => void` | Node | Clear SHA/ref-aware file timestamp cache after commits/merges |
| `gitShow` / `gitLsTree` / `gitRevParse` | `(repoRoot: string, ref: string, ...) => Promise<...>` | Node | Checkout-free Git plumbing primitives |

#### `meta.ts` & `templates.ts`

| Export | Signature | Runtime | Usage |
| --- | --- | --- | --- |
| `TRACKED_META_KINDS` | `readonly ['pr-learning', 'codebase-learning', 'external-source-learning', 'session-learning', 'incident-learning', 'dream-learning']` | Node | Git-tracked record templates stored in `.meta/records/` |
| `LOCAL_META_KINDS` | `readonly ['session-summary', 'external-source-extract']` | Node | Git-ignored record templates stored in `.meta/local/records/` |
| `isLocalMetaKind` | `(kind: string) => boolean` | Node | Route local capture templates to `.meta/local/records/` |
| `createMetaRecord` | `(entry: WikiTarget, target: string, kind: string, content: string, opts?: CreateMetaRecordOptions) => Promise<MetaRecordResult>` | Node | Allocate `YYYYMMDD-<slug>.md` with collision suffixes and reindex `META.md` |
| `deprecateMetaRecord` | `(entry: WikiTarget, recordRelPath: string, opts?: DeprecateMetaOptions) => Promise<MetaRecordResult>` | Node | Patch deprecation frontmatter without altering body bytes and reindex `META.md` |
| `initMeta` / `reindexMeta` | `(wikiOrEntries?: string \| WikiTarget[]) => Promise<MetaResult>` | Node | Seed or rebuild `META.md` indexes across wikis and articles |
| `seedTemplates` / `refreshTemplates` / `listTemplates` | `(bundledDir: string, opts?) => Promise<...>` | Node | Manage bundled and user-overridden article & meta templates |

## Implementation

### Artifact Security & Link Resolution

- `readPageMetaArtifact()` normalizes paths, rejects `..`, null bytes, and leading slashes, verifies realpath containment inside `<slug>/.meta/artifacts/` on disk, and uses `git show` (binary buffer) when a `ref` is supplied.
- When a wiki still carries legacy gitignored `.meta/records/` on disk, `readPageRevision()` surfaces them only for the HEAD commit (`fromLegacyDisk: true`) and never leaks them into older historical SHAs.

## References

- [Core Overview](README.md)
- [User Guide: Source Metadata & Provenance](../../user-guide/source-metadata.md)
- [Rendering & Site Architecture](rendering-and-site.md)
- Source: `libs/diffwiki-core/src/{history,git,meta,templates}.ts`
