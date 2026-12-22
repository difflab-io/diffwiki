# Wikis & Git Discovery

<!-- Component type: library -->
<!-- Path: libs/diffwiki-core/src/{wikis,repo,git,forge,registry,migrate}.ts -->

## Overview

A wiki is the primary organizational unit in diffwiki: one remembered entry in `~/.diffwiki/wikis.json` (schema version 2) backed by exactly one Git repository (or a subdirectory inside a monorepo). Every article inside a wiki is a directory (`<slug>/index.md` or `index.mdx`) with colocated metadata under `<slug>/.meta/`, and wiki-wide metadata lives under `<wiki-root>/.meta/`.

## Requirements

- Every wiki records a stable `id`, URL-safe `slug` (no `.`), `source` (`local` or `remote` + optional `remoteUrl`/`forge`/`defaultBranch`), content `path`, `repoRoot`, normalized `subPath`, `managed` flag, and cached `writable` state.
- Remote and local discovery checks single-path `diffwiki.yaml` first (`path` defaults to `.`), falls back to `docs/`, and rejects repositories with neither (`WikiSourceNotFoundError`).
- Two wikis from different subpaths in the same monorepo register independently (`id = <repoId>:<subPath>`), while adding the same repo+subpath twice throws `WikiAlreadyAddedError`.
- Linked Git worktrees are refused (`WorktreeNotAllowedError`).
- Editability is determined by local-only status (`writable: true`) or `ForgeAdapter.canPush()` (`gh api repos/{owner}/{repo} --jq '.permissions.push'`), defaulting to read-only (`writable: false`) when unauthenticated or unsupported.
- `removeWiki` is unregister-only by default. `--delete-clone` deletes only managed `wikis/<slug>/repo`, rejects dirty/unpushed clones unless `--force`, and never deletes user checkouts or `personal`.
- `.meta/` is git-ignored in `SYNC_GITIGNORE_ENTRIES` so colocated metadata stays local until follow-up `DIFF-403` adds opt-in metadata sync.
- Built-in SemVer migrations chain automatically in ascending `toVersion` order: `first-class-wikis` (`0.0.0 -> 0.24.0`) followed by `article-dirs-and-colocated-meta` (`0.24.0 -> 0.27.0`).

## Design

```mermaid
flowchart LR
  Add["diffwiki add / init / UI Git URL"] --> Discover["wikis.ts: discoverWikiInRepo"]
  Discover -->|"diffwiki.yaml else docs/"| Identity["id = repoId + ':' + subPath"]
  Identity --> Perm["ForgeAdapter.canPush()"]
  Perm --> Reg["~/.diffwiki/wikis.json (v2)"]
  Reg --> Consumers["CLI + SvelteKit UI + Static Export"]
```

## Storage Layout

```text
~/.diffwiki/
├── wikis.json                            # schema version 2 registry
├── config.json                           # version (0.27.0), appliedMigrations, assetChecksums, defaultWiki, defaultSearch, editor, showSystem, syncUser
└── wikis/
    └── <slug>/
        ├── repo/                         # managed clone (when managed: true)
        │   ├── .gitignore                # ignores .meta/ until DIFF-403
        │   ├── .meta/                    # wiki-wide metadata (META.md, records/, attachments/)
        │   └── <topic>/<article>/
        │       ├── index.md              # article content (or index.mdx)
        │       └── .meta/                # article-scoped metadata
        └── meta/                         # retained legacy pre-0.27.0 mirror (read-only archive if migrated)
```

## Interfaces and Contracts

| Export | Signature | Runtime | Usage |
| --- | --- | --- | --- |
| `MIGRATIONS` | `Migration[]` (`first-class-wikis` `0.0.0 -> 0.24.0`, `article-dirs-and-colocated-meta` `0.24.0 -> 0.27.0`) | Node | Built-in ordered SemVer migration pipeline |
| `runMigrations` | `(opts?: RunMigrationsOptions) => Promise<MigrationRunResult>` | Node | Chain pending migrations from `config.json` version to `targetVersion` |
| `assertHomeCurrent` | `(opts?: DetectHomeVersionOptions) => Promise<HomeVersionStatus>` | Node | Startup guard rejecting unmigrated or newer homes |
| `articleDirsAndColocatedMetaMigration` | `Migration` (`0.24.0 -> 0.27.0`) | Node | Convert flat leaves to `<slug>/index.md`, rewrite relative links, copy legacy meta into `.meta/` |

## Error Types

| Error class | Thrown when |
| --- | --- |
| `WikiNotFoundError` | Slug is not registered in `wikis.json` |
| `WikiAlreadyAddedError` | The same `repoId + subPath` is already registered |
| `WikiSourceNotFoundError` | Target repository has neither `diffwiki.yaml` nor `docs/` |
| `WikiReadOnlyError` | Article write, tag edit, editor open, or explicit push targets a wiki with `writable: false` |
| `WorktreeNotAllowedError` | Local registration runs inside a linked Git worktree |
| `LegacyMigrationRequiredError` | Home needs one or more pending SemVer migrations (`0.0.0 -> 0.24.0 -> 0.27.0`) |
| `HomeVersionTooNewError` | `config.json` version is newer than the running CLI |
| `ChecksumVerificationError` | Copy-only or rewrite verification fails byte count or SHA-256 check |
| `TargetConflictError` | Migration target already exists (e.g. both `<slug>.md` and `<slug>/index.md`) |
| `DirtyWikiCloneError` | `--delete-clone` targets a managed clone with uncommitted or unpushed changes without `--force` |

## References

- [Wiki discovery & registry](../../libs/diffwiki-core/src/wikis.ts)
- [Forge adapter & push checks](../../libs/diffwiki-core/src/forge.ts)
- [SemVer migration runner](../../libs/diffwiki-core/src/migrate.ts)
- [v1 to v2 wiki migration](../../libs/diffwiki-core/src/migrations/first-class-wikis.ts)
- [Article dirs & colocated metadata migration](../../libs/diffwiki-core/src/migrations/article-dirs-and-colocated-meta.ts)
- [Source metadata architecture](./source-metadata.md)
- [Static site generation](./static-site-generation.md)
