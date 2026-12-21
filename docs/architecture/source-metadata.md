# Source metadata and colocated storage — software architecture

## Overview

Every Diffwiki article is a directory (`<slug>/index.md` or `index.mdx`) with its metadata colocated under `<slug>/.meta/`. Wiki-wide metadata lives under `<wiki-root>/.meta/`. This colocated layout keeps original evidence — user requests, PR review feedback, Before/After snippets, external extracts, and maintenance records — right beside the article while staying invisible to navigation, search, graphs, linting, static exports, and Git sync (deferred to `DIFF-403`).

## Requirements

### Functional

- Store every article as `<slug>/index.md` (or `index.mdx`) with no flat-file read fallback; reject dot-prefixed slug segments such as `.meta` with `InvalidTargetError`.
- Colocate wiki-wide metadata at `<wiki-root>/.meta/` and article metadata at `<article-dir>/.meta/` (`META.md`, `records/YYYYMMDD-<slug>.md`, `attachments/YYYYMMDD-<slug>/`).
- Ship 9 bundled `category: meta` templates (`history`, `external-source-extract`, `dream-learning`, `session-summary`, `session-learning`, `pr-learning`, `external-source-learning`, `codebase-learning`, `incident-learning`) and accept user-defined `category: meta` templates dynamically.
- Support immutable deprecation (`diffwiki meta deprecate`) that sets `status: deprecated`, `deprecated_at`, `deprecated_reason`, and `superseded_by` in YAML frontmatter, preserves the Markdown body byte-for-byte, and separates deprecated records under `## Deprecated` in `META.md`.
- Exclude `.meta/` from `browse`, `lint`, `diffwiki-graph`, `diffwiki-search` (`native`, `ripgrep`, `qmd`), `watch.ts`, and Git sync (`SYNC_GITIGNORE_ENTRIES`).
- Migrate existing flat-file wikis and legacy `~/.diffwiki/wikis/<slug>/meta/` stores via the SemVer migration `article-dirs-and-colocated-meta` (`0.24.0 -> 0.27.0`).

### Non-Functional

- Preserve verbatim human quotes, Before/After code snippets, unknown fields, and raw record bytes without article lint or prose tightening.
- Reject traversal and symlinked paths inside `.meta/`.
- Keep `article remove` non-destructive to `.meta/`: delete only `index.md` so provenance survives.
- Retain legacy `~/.diffwiki/wikis/<slug>/meta/` directories byte-for-byte intact during migration and verify copies with SHA-256 checksums.

## Design

### Storage Layout

```text
<wiki-root>/
├── .gitignore                                 # includes .meta/ (sync deferred to DIFF-403)
├── .meta/
│   ├── META.md                                # wiki-wide generated index (active + ## Deprecated)
│   ├── records/
│   │   └── YYYYMMDD-<slug>.md                 # wiki-wide metadata records
│   └── attachments/
│       └── YYYYMMDD-<slug>/                   # raw session logs, diffs, screenshots, extracts
└── <topic>/
    └── <article-slug>/
        ├── index.md                           # or index.mdx
        └── .meta/
            ├── META.md                        # article-scoped index (active + ## Deprecated)
            ├── records/
            │   └── YYYYMMDD-<slug>.md         # article-scoped metadata records
            └── attachments/
                └── YYYYMMDD-<slug>/           # raw files attached to that record
```

### Components and Responsibilities

```mermaid
flowchart LR
  evidence[Session, PR, codebase, external evidence] --> skills[dw-remember / dw-learn / dw-dream]
  skills --> cli[diffwiki CLI]
  cli --> articles[articles.ts]
  cli --> templates[templates.ts]
  cli --> meta[meta.ts]
  articles --> content["<slug>/index.md"]
  meta --> colocated["<slug>/.meta/ and <wiki-root>/.meta/"]
  templates --> defaults[Bundled + user category: meta templates]
  skills -->|Fill verbatim records| colocated
  content --> readers[browse / search / graph / lint / watch / export]
```

- `articles.ts` creates `<slug>/index.md`, seeds `<slug>/.meta/META.md`, rejects dot-prefixed segments, and removes only `index.md` on `removeArticle`.
- `meta.ts` allocates `YYYYMMDD-<slug>.md` records (with `-2`, `-3` collision suffixes under exclusive `wx` creation), updates active and `## Deprecated` sections between `<!-- diffwiki:meta:start -->` and `<!-- diffwiki:meta:end -->`, and patches frontmatter-only deprecation metadata via `deprecateMetaRecord()`.
- Readers (`browse.ts`, `lint.ts`, `diffwiki-graph`, `diffwiki-search` `native`/`ripgrep`/`qmd`, and `apps/wiki` `watch.ts`) skip every dot-prefixed directory and match only directory index files (`index.md`/`index.mdx`/`README.md`/`README.mdx`).

### Record Structure and Deprecation

Every bundled `category: meta` template follows a terse Simple English four-section structure:

1. `## Summary` — 1 to 2 sentences explaining what the metadata proves.
2. `## Context` — `###` subsections per comment or snippet group with **verbatim unparaphrased quotes** and clear `Before` / `After` snippets from PR commits or `.difflab/plans/*/revisions/*.md`.
3. `## Implication` — conceptual summary or reusable recipe (optional `###` headings, Mermaid diagrams, generalized code); multi-article provenance links via carryover `.meta/` links rather than listing updated articles.
4. `## References` — bottom section with readable Markdown link titles for external docs, PRs, commits, session locators, carryover `.meta/` records, and `.meta/attachments/` files.

```mermaid
stateDiagram-v2
  [*] --> Active: diffwiki meta new --template <shape> --title <text>
  Active --> Deprecated: diffwiki meta deprecate --superseded-by <new> --reason <why>
  note right of Deprecated: Body bytes unchanged; listed under ## Deprecated in META.md
```

### Interfaces and Contracts

#### CLI Commands (`apps/diffwiki`)

| Command | Purpose | Runtime |
| --- | --- | --- |
| `diffwiki meta init [wiki] [--json]` | Seed `<wiki-root>/.meta/META.md` and `<slug>/.meta/META.md` for all articles | Node / CLI |
| `diffwiki meta new <wiki[:slug-or-path]> --template <shape> [--title <text>] [--json]` | Allocate `YYYYMMDD-<slug>.md` from any bundled or user `category: meta` template | Node / CLI |
| `diffwiki meta deprecate <wiki>:<record-rel-path> [--superseded-by <path>] [--reason <text>] [--json]` | Mark a record `status: deprecated` in frontmatter without changing body bytes | Node / CLI |
| `diffwiki meta reindex [wiki] [--json]` | Rebuild generated `META.md` sections (`Active`, `Dream learnings`, `## Deprecated`) | Node / CLI |
| `diffwiki templates list --category meta [--json]` | List effective bundled and user-defined `category: meta` templates | Node / CLI |

#### Core API (`diffwiki-core`)

| Export | Signature | Runtime | Usage |
| --- | --- | --- | --- |
| `META_KINDS` | `readonly ['history', 'external-source-extract', 'dream-learning', 'session-summary', 'session-learning', 'pr-learning', 'external-source-learning', 'codebase-learning', 'incident-learning']` | Node | Built-in `category: meta` template kinds |
| `ensureWikiMeta` | `(entry: Pick<WikiEntry, 'slug' \| 'path'>) => Promise<void>` | Node | Seed `<wiki-root>/.meta/META.md` |
| `ensureArticleMeta` | `(entry: Pick<WikiEntry, 'slug' \| 'path'>, articleRelPath: string) => Promise<string>` | Node | Seed `<article-dir>/.meta/META.md` |
| `createMetaRecord` | `(entry, target, kind, opts?: CreateMetaRecordOptions) => Promise<MetaRecordResult>` | Node | Allocate `YYYYMMDD-<slug>.md` with exclusive creation |
| `deprecateMetaRecord` | `(entry, recordRelPath, opts?: DeprecateMetaOptions) => Promise<MetaRecordResult>` | Node | Patch deprecation frontmatter and reindex |
| `reindexMeta` | `(entries: readonly Pick<WikiEntry, 'slug' \| 'path'>[]) => Promise<MetaInitResult>` | Node | Scan `.meta/records/*.md` and refresh `META.md` |

## Implementation

### Bundled `category: meta` Templates

| Kind | Primary signal captured |
| --- | --- |
| `session-summary` | End-of-session digest with verbatim user requests, outcomes, and raw session attachments |
| `session-learning` | Reusable pattern or gotcha discovered during a live session |
| `pr-learning` | Verbatim human PR/MR or plan-revision feedback with Before/After diffs |
| `external-source-learning` | Reusable conceptual recipe distilled from external docs, papers, or posts |
| `codebase-learning` | Codebase pattern or constraint backed by exact file/line excerpts |
| `incident-learning` | Debugging or production incident with verbatim error evidence and prevention |
| `history` | Raw chronological session requests, commands, outputs, and rationale |
| `external-source-extract` | Verbatim static excerpt captured from an external URL with retrieval metadata |
| `dream-learning` | Maintenance rewrite, merge, or deprecation recorded by `dw-dream` |

### Migration (`0.24.0 -> 0.27.0`)

`article-dirs-and-colocated-meta` in `libs/diffwiki-core/src/migrations/article-dirs-and-colocated-meta.ts` converts existing flat `<slug>.md`/`.mdx` leaves in managed and local writable wikis to `<slug>/index.md`/`.mdx`, rewrites relative links outside frontmatter and code blocks, copies legacy `~/.diffwiki/wikis/<slug>/meta/` records and attachments into colocated `.meta/` with updated `article_path` headers, verifies copies via SHA-256 digests, commits only clean moves in managed repos while keeping dirty/untracked files uncommitted and `.meta/` git-ignored, skips read-only wikis with a warning, rolls back newly created targets on conflict or checksum failure, and retains legacy meta directories untouched.

## References

- [Core metadata implementation](../../libs/diffwiki-core/src/meta.ts)
- [Article directory storage](../../libs/diffwiki-core/src/articles.ts)
- [Colocated metadata migration](../../libs/diffwiki-core/src/migrations/article-dirs-and-colocated-meta.ts)
- [CLI metadata commands](../../apps/diffwiki/src/cmd/meta.ts)
- [Shared source-capture rules](../../skills/shared/references/source-capture.md)
- [Wikis & Git discovery](./wikis.md)
