# Source metadata and colocated storage — software architecture

## Overview

Every Diffwiki article is a directory (`<slug>/index.md` or `index.mdx`) with its metadata colocated under `<slug>/.meta/`. Wiki-wide metadata lives under `<wiki-root>/.meta/`. Under `DIFF-403` / `ADR-0001`, structured learning records (`<slug>/.meta/META.md` and `<slug>/.meta/records/*.md`) are **Git-tracked** so reviewers inspect verbatim evidence directly in PRs and historical commits via `git show <sha>:<slug>/.meta/records/*`. Raw session logs, scratch extracts, and binary attachments live under `.meta/local/` and `.meta/attachments/` and stay **Git-ignored** via `SYNC_GITIGNORE_ENTRIES`. All `.meta/` files remain invisible to navigation, search, graphs, linting, and static exports.

## Requirements

### Functional

- Store every article as `<slug>/index.md` (or `index.mdx`) with no flat-file read fallback; reject dot-prefixed slug segments such as `.meta` with `InvalidTargetError`.
- Split colocated `.meta/` into Git-tracked learning records (`META.md`, `records/YYYYMMDD-<slug>.md`) and Git-ignored local captures (`local/records/YYYYMMDD-<slug>.md`, `attachments/YYYYMMDD-<slug>/`).
- Ship 9 bundled `category: meta` templates partitioned into:
  - **Git-tracked (`TRACKED_META_KINDS`):** `pr-learning`, `codebase-learning`, `external-source-learning`, `session-learning`, `incident-learning`, `dream-learning`.
  - **Git-ignored local (`LOCAL_META_KINDS`):** `history`, `session-summary`, `external-source-extract`.
  - Accept user-defined `category: meta` templates dynamically (tracked by default).
- Support immutable deprecation (`diffwiki meta deprecate`) that sets `status: deprecated`, `deprecated_at`, `deprecated_reason`, and `superseded_by` in YAML frontmatter, preserves the Markdown body byte-for-byte, and separates deprecated records under `## Deprecated` in `META.md`.
- Exclude `.meta/` from `browse`, `lint`, `diffwiki-graph`, `diffwiki-search` (`native`, `ripgrep`, `qmd`), `watch.ts`, and static exports; track `<slug>/.meta/records/` and `<slug>/.meta/META.md` in Git while ignoring `**/.meta/local/` and `**/.meta/attachments/`.
- Surface historical `.meta/records/*.md` snapshots alongside past article revisions via checkout-free `readPageRevision()` (`git ls-tree` + `git show` + `git diff-tree`) and the `VersionHistoryDrawer` UI.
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
├── .gitignore                                 # ignores **/.meta/local/ and **/.meta/attachments/
├── .meta/
│   ├── META.md                                # wiki-wide generated index (Git-tracked)
│   ├── records/
│   │   └── YYYYMMDD-<slug>.md                 # Git-tracked wiki-wide learning records
│   ├── local/
│   │   └── records/YYYYMMDD-<slug>.md         # Git-ignored session-summary / history / extracts
│   └── attachments/
│       └── YYYYMMDD-<slug>/                   # Git-ignored raw session logs, diffs, screenshots
└── <topic>/
    └── <article-slug>/
        ├── index.md                           # or index.mdx
        └── .meta/
            ├── META.md                        # article-scoped generated index (Git-tracked)
            ├── records/
            │   └── YYYYMMDD-<slug>.md         # Git-tracked article learning records (committed in PRs)
            ├── local/
            │   └── records/YYYYMMDD-<slug>.md # Git-ignored local logs & extracts
            └── attachments/
                └── YYYYMMDD-<slug>/           # Git-ignored raw files attached to that record
```

### Components and Responsibilities

```mermaid
flowchart LR
  evidence[Session, PR, codebase, external evidence] --> skills[dw-remember / dw-learn / dw-dream]
  skills --> cli[diffwiki CLI]
  cli --> articles[articles.ts / learning-pr.ts]
  cli --> templates[templates.ts]
  cli --> meta[meta.ts]
  articles --> content["<slug>/index.md"]
  meta --> tracked["Git-tracked: <slug>/.meta/records/ + META.md"]
  meta --> local["Git-ignored: <slug>/.meta/local/ + attachments/"]
  tracked --> git["Git commits, learning/* PRs, publish/* PRs, history.ts"]
  content --> readers[browse / search / graph / lint / watch / export]
```

- `articles.ts` creates `<slug>/index.md`, seeds `<slug>/.meta/META.md`, rejects dot-prefixed segments, and removes only `index.md` on `removeArticle`.
- `meta.ts` routes `LOCAL_META_KINDS` to `.meta/local/records/` and `TRACKED_META_KINDS` (plus custom templates) to `.meta/records/`, allocates `YYYYMMDD-<slug>.md` records (with `-2`, `-3` collision suffixes under exclusive `wx` creation), updates active and `## Deprecated` sections between `<!-- diffwiki:meta:start -->` and `<!-- diffwiki:meta:end -->`, and patches frontmatter-only deprecation metadata via `deprecateMetaRecord()`.
- `history.ts` inspects `<slug>/.meta/records/` at any historical commit SHA without changing the working tree checkout, reporting per-commit `added`, `modified`, `deprecated`, and `unchanged` statuses.
- Readers (`browse.ts`, `lint.ts`, `diffwiki-graph`, `diffwiki-search` `native`/`ripgrep`/`qmd`, and `apps/wiki` `watch.ts`) skip every dot-prefixed directory and match only directory index files (`index.md`/`index.mdx`/`README.md`/`README.mdx`).

### Record Structure and Deprecation

Every bundled `category: meta` template follows a terse, scannable Simple English four-section structure:

1. `## Summary` — 1 to 2 sentences explaining what triggered the learning and what rule/pattern it establishes, paired with a compact 2–5 row GFM source metadata table.
2. `## Context` — `###` subsections in causal **`Before → Feedback → After`** order: exact prior code/report/screenshot (`../artifacts/<file>`), speaker-labeled verbatim blockquotes (≤4 turns), `**Source:**` doc excerpts (≤15 lines), and `file:lines` + focused `diff` or real-language fences (≤20 lines). Every Git-tracked record is 100% self-contained (never pointer stubs).
3. `## Implication` — conceptual summary or reusable recipe (optional `###` headings, tables, Mermaid diagrams, generalized code); never lists updated articles.
4. `## References` — bottom section with real verifiable external URLs (PRs, commits, issues, docs), Git-tracked `../artifacts/<file>` files, or published wiki article paths (relative from `.meta/records/`). Tracked records never link gitignored `.meta/local/`, `.meta/attachments/`, or other wikis.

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
| `diffwiki meta new <wiki[:slug-or-path]> --template <shape> [--title <text>] [--json]` | Allocate `YYYYMMDD-<slug>.md` in `.meta/records/` (tracked) or `.meta/local/records/` (local-only) | Node / CLI |
| `diffwiki meta deprecate <wiki>:<record-rel-path> [--superseded-by <path>] [--reason <text>] [--json]` | Mark a record `status: deprecated` in frontmatter without changing body bytes | Node / CLI |
| `diffwiki meta reindex [wiki] [--json]` | Rebuild generated `META.md` sections (`Active`, `Dream learnings`, `## Deprecated`) | Node / CLI |
| `diffwiki templates list --category meta [--json]` | List effective bundled and user-defined `category: meta` templates | Node / CLI |

#### Core API (`diffwiki-core`)

| Export | Signature | Runtime | Usage |
| --- | --- | --- | --- |
| `TRACKED_META_KINDS` | `readonly ['pr-learning', 'codebase-learning', 'external-source-learning', 'session-learning', 'incident-learning', 'dream-learning']` | Node | Git-tracked learning record kinds under `.meta/records/` |
| `LOCAL_META_KINDS` | `readonly ['session-summary', 'external-source-extract']` | Node | Git-ignored local capture kinds under `.meta/local/records/` |
| `META_KINDS` | `readonly [...LOCAL_META_KINDS, ...TRACKED_META_KINDS]` | Node | All built-in `category: meta` template kinds |
| `isLocalMetaKind` | `(kind: string) => boolean` | Node | Return `true` when `kind` belongs in `.meta/local/records/` |
| `ensureWikiMeta` | `(entry: WikiTarget) => Promise<string>` | Node | Seed `<wiki-root>/.meta/META.md` |
| `ensureArticleMeta` | `(entry: WikiTarget, articlePath: string) => Promise<string>` | Node | Seed `<article-dir>/.meta/META.md` |
| `createMetaRecord` | `(entry: WikiTarget, target: string, kind: string, opts?: CreateMetaRecordOptions) => Promise<MetaRecordResult>` | Node | Allocate `YYYYMMDD-<slug>.md` with exclusive creation in tracked or local dir |
| `deprecateMetaRecord` | `(entry: WikiTarget, recordRelPath: string, opts?: DeprecateMetaOptions) => Promise<MetaRecordResult>` | Node | Patch deprecation frontmatter and reindex |
| `readPageMetaArtifact` | `(wiki: string, slug: string, artifactPath: string, opts?: ReadPageMetaArtifactOptions) => Promise<MetaArtifactData \| null>` | Node | Read Git-tracked binary/text artifact from `<slug>/.meta/artifacts/` at a ref or on disk |
| `reindexMeta` | `(wikiOrEntries?: string \| WikiTarget[]) => Promise<MetaResult>` | Node | Scan tracked `.meta/records/*.md` and refresh `META.md` |

## Implementation

### Bundled `category: meta` Templates

| Kind | Git Tracking | Primary signal captured |
| --- | --- | --- |
| `session-learning` | Tracked (`.meta/records/`) | Reusable pattern or gotcha discovered during a live session |
| `pr-learning` | Tracked (`.meta/records/`) | Verbatim human PR/MR or plan-revision feedback with Before/After diffs |
| `external-source-learning` | Tracked (`.meta/records/`) | Reusable conceptual recipe distilled from external docs, papers, or posts |
| `codebase-learning` | Tracked (`.meta/records/`) | Codebase pattern or constraint backed by exact file/line excerpts |
| `incident-learning` | Tracked (`.meta/records/`) | Debugging or production incident with verbatim error evidence and prevention |
| `dream-learning` | Tracked (`.meta/records/`) | Maintenance rewrite, merge, or deprecation recorded by `dw-dream` |
| `session-summary` | Ignored (`.meta/local/records/`) | End-of-session digest with verbatim user requests, outcomes, and raw attachments |
| `external-source-extract` | Ignored (`.meta/local/records/`) | Verbatim static excerpt captured from an external URL with retrieval metadata |

### Migration (`0.24.0 -> 0.27.0`)

`article-dirs-and-colocated-meta` in `libs/diffwiki-core/src/migrations/article-dirs-and-colocated-meta.ts` converts existing flat `<slug>.md`/`.mdx` leaves in managed and local writable wikis to `<slug>/index.md`/`.mdx`, rewrites relative links outside frontmatter and code blocks, copies legacy `~/.diffwiki/wikis/<slug>/meta/` records and attachments into colocated `.meta/` with updated `article_path` headers, verifies copies via SHA-256 digests, updates `.gitignore` with `SYNC_GITIGNORE_ENTRIES` (`**/.meta/local/`, `**/.meta/attachments/`), skips read-only wikis with a warning, rolls back newly created targets on conflict or checksum failure, and retains legacy meta directories untouched.

## References

- [ADR-0001: Git-native sync & publishing](../../adr/0001-git-sync-and-publishing/ADR.md)
- [Core metadata implementation](../../libs/diffwiki-core/src/meta.ts)
- [Checkout-free version history](../../libs/diffwiki-core/src/history.ts)
- [Article directory storage](../../libs/diffwiki-core/src/articles.ts)
- [Colocated metadata migration](../../libs/diffwiki-core/src/migrations/article-dirs-and-colocated-meta.ts)
- [CLI metadata commands](../../apps/diffwiki/src/cmd/meta.ts)
- [Shared source-capture rules](../../skills/shared/references/source-capture.md)
- [Wikis & Git discovery](./wikis.md)
