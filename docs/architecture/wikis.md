# Wikis & Git Discovery

<!-- Component type: library -->
<!-- Path: libs/diffwiki-core/src/{wikis,repo,git,forge,registry,migrate}.ts -->

## Overview

A wiki is the primary organizational unit in diffwiki: one remembered entry in `~/.diffwiki/wikis.json` (schema version 2) backed by exactly one Git repository (or a subdirectory inside a monorepo). Topics live as plain nested folders inside a wiki rather than separate wikis.

## Requirements

- Every wiki records a stable `id`, URL-safe `slug` (no `.`), `source` (`local` or `remote` + optional `remoteUrl`/`forge`/`defaultBranch`), content `path`, `repoRoot`, normalized `subPath`, `managed` flag, and cached `writable` state.
- Remote and local discovery checks single-path `diffwiki.yaml` first (`path` defaults to `.`), falls back to `docs/`, and rejects repositories with neither (`WikiSourceNotFoundError`).
- Two wikis from different subpaths in the same monorepo register independently (`id = <repoId>:<subPath>`), while adding the same repo+subpath twice throws `WikiAlreadyAddedError`.
- Linked Git worktrees are refused (`WorktreeNotAllowedError`).
- Editability is determined by local-only status (`writable: true`) or `ForgeAdapter.canPush()` (`gh api repos/{owner}/{repo} --jq '.permissions.push'`), defaulting to read-only (`writable: false`) when unauthenticated or unsupported.
- `removeWiki` is unregister-only by default. `--delete-clone` deletes only managed `wikis/<slug>/repo`, keeps `wikis/<slug>/meta`, rejects dirty/unpushed clones unless `--force`, and never deletes user checkouts or `personal`.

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
├── wikis.json                    # schema version 2 registry
├── config.json                   # version, appliedMigrations, assetChecksums, defaultWiki, defaultSearch, editor, showSystem, syncUser
└── wikis/
    └── <slug>/
        ├── repo/                 # managed clone (when managed: true)
        └── meta/                 # per-wiki source provenance store
```

## Error Types

| Error class | Thrown when |
|---|---|
| `WikiNotFoundError` | Slug is not registered in `wikis.json` |
| `WikiAlreadyAddedError` | The same `repoId + subPath` is already registered |
| `WikiSourceNotFoundError` | Target repository has neither `diffwiki.yaml` nor `docs/` |
| `WikiReadOnlyError` | Article write, tag edit, editor open, or explicit push targets a wiki with `writable: false` |
| `WorktreeNotAllowedError` | Local registration runs inside a linked Git worktree |
| `LegacyMigrationRequiredError` | Legacy `registry.json` or `collections/` exists without `wikis.json` |
| `MigrationVerificationError` | Copy-only migration file count or SHA-256 verification fails |
| `DirtyWikiCloneError` | `--delete-clone` targets a managed clone with uncommitted or unpushed changes without `--force` |

## References

- `libs/diffwiki-core/src/wikis.ts` — discovery, registration, refresh, URL opening, and safe removal.
- `libs/diffwiki-core/src/forge.ts` — `ForgeAdapter` and `GitHubForge.canPush()`.
- `libs/diffwiki-core/src/migrate.ts` & `libs/diffwiki-core/src/migrations/first-class-wikis.ts` — one-way migration runner and copy-only `v1 -> v2` migration with SHA-256 verification.
- [`docs/architecture/static-site-generation.md`](static-site-generation.md) — default-wiki static export.
- [`docs/architecture.md`](../architecture.md) — monorepo and SvelteKit overview.
