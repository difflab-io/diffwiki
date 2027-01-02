# `meta.ts` & `templates.ts`: software architecture

## Overview

`libs/diffwiki-core/src/meta.ts` owns colocated `<slug>/.meta/` provenance storage, routing Git-tracked learning records to `.meta/records/` and Git-ignored local captures to `.meta/local/records/`, allocating collision-safe `YYYYMMDD-<slug>.md` files, patching frontmatter-only deprecations, and maintaining generated `META.md` indexes. `templates.ts` manages seeding, drift inspection, and safe refreshing of bundled article and `category: meta` templates in `~/.diffwiki/templates/`.

## Requirement

### Functional

- Partition bundled `category: meta` kinds into `TRACKED_META_KINDS` (`pr-learning`, `codebase-learning`, `external-source-learning`, `session-learning`, `incident-learning`, `dream-learning`) and `LOCAL_META_KINDS` (`session-summary`, `external-source-extract`), treating custom user meta templates as tracked by default.
- Allocate `YYYYMMDD-<slug>.md` records with exclusive creation (`wx`) and `-2`, `-3` collision suffixes.
- Deprecate records immutably (`deprecateMetaRecord`) by updating frontmatter only (`status: deprecated`, `deprecated_at`, `deprecated_reason`, `superseded_by`) while preserving body bytes verbatim.
- Rebuild `META.md` generated sections (`Active`, `Dream learnings`, `## Deprecated`) between `<!-- diffwiki:meta:start -->` and `<!-- diffwiki:meta:end -->`.
- Seed and refresh bundled templates tracked by `assetChecksums` in `config.json` without overwriting user edits.

### Non-Functional

- Security: reject traversal segments and symlinks when resolving article or record paths under `.meta/`.
- Fidelity: never apply prose tightening or article lint rules to `.meta/` records.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  Callers["CLI cmd/meta.ts, articles.ts, learning-pr.ts, wikis.ts"] --> Meta["meta.ts"]
  Doctor["doctor.ts + cmd/templates.ts"] --> Tpl["templates.ts"]
  Meta --> Wikis["wikis.ts"]
  Tpl --> Config["config/"]
  Tpl --> FM["frontmatter.ts"]
  Tpl --> Paths["store/ (templatesDir)"]
```

### Data and Control Flow

```mermaid
stateDiagram-v2
  [*] --> Active: createMetaRecord() [wx create + reindex META.md]
  Active --> Deprecated: deprecateMetaRecord() [frontmatter patch only; body bytes intact]
  note right of Deprecated: Listed under ## Deprecated in META.md and sorted after active records in /meta
```

```text
<article-dir>/.meta/
├── META.md                             # Git-tracked generated index
├── records/YYYYMMDD-<slug>.md          # Git-tracked learning records
├── artifacts/<file>                    # Git-tracked visual/report proof files
├── local/records/YYYYMMDD-<slug>.md    # Git-ignored session summaries & extracts
└── attachments/YYYYMMDD-<slug>/        # Git-ignored raw transcripts & dumps
```

### Interfaces and Contracts

```ts
import { createMetaRecord, deprecateMetaRecord, listTemplates, reindexMeta } from 'diffwiki-core';

const rec = await createMetaRecord(entry, 'recipes/setup', 'pr-learning', '## Summary\n...', {
  title: 'Pin Bun version',
});
await deprecateMetaRecord(entry, rec.relPath, {
  supersededBy: '20261230-lockfile.md',
  reason: 'Replaced by mise lockfile workflow',
});
await reindexMeta('personal');
const metaTemplates = await listTemplates(bundledDir, { category: 'meta' });
```

#### `meta.ts`

```ts
const TRACKED_META_KINDS = [
  'pr-learning',
  'codebase-learning',
  'external-source-learning',
  'session-learning',
  'incident-learning',
  'dream-learning',
] as const;

const LOCAL_META_KINDS = ['session-summary', 'external-source-extract'] as const;

function isLocalMetaKind(kind: string): boolean;
function validateMetaArticlePath(articlePath: string): string;
function resolveMetaArticleFile(wikiRoot: string, articlePath: string): Promise<string>;
function colocatedMetaDir(wikiRoot: string, articlePath?: string): string;
function ensureWikiMeta(entry: WikiTarget): Promise<string>;
function ensureArticleMeta(entry: WikiTarget, articlePath: string): Promise<string>;
function createMetaRecord(entry: WikiTarget, target: string, kind: string, content: string, opts?: CreateMetaRecordOptions): Promise<MetaRecordResult>;
function deprecateMetaRecord(entry: WikiTarget, recordRelPath: string, opts?: DeprecateMetaOptions): Promise<MetaRecordResult>;
function initMeta(wikiOrEntries?: string | WikiTarget[]): Promise<MetaResult>;
function reindexMeta(wikiOrEntries?: string | WikiTarget[]): Promise<MetaResult>;
```

#### `templates.ts`

```ts
type TemplateCategory = 'article' | 'meta';

function seedTemplates(bundledDir: string): Promise<SeedResult>;
function refreshTemplates(bundledDir: string, opts?: RefreshTemplatesOptions): Promise<AssetRefreshResult>;
function inspectTemplateDrift(bundledDir: string): Promise<AssetRefreshResult>;
function listTemplateShapes(bundledDir?: string): Promise<string[]>;
function listTemplates(bundledDir?: string, opts?: { category?: TemplateCategory }): Promise<TemplateInfo[]>;
```

## Implementation

- Bundled templates live in `apps/diffwiki/templates/` and are vendored into `skills/shared/references/templates/` via `mise run skills:build`.

## References

- [Core Overview](index.md)
- [`history.ts`](history.md)
- [User Guide: Source Metadata & Provenance](../../user-guide/source-metadata.md)
- Source: `libs/diffwiki-core/src/meta.ts`, `libs/diffwiki-core/src/templates.ts`
