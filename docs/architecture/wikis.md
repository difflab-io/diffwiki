# Wikis, Git Discovery, Policy & Governance

<!-- Component type: library -->
<!-- Path: libs/diffwiki-core/src/{wikis,project,repo,git,forge,registry,migrate,doctor}.ts -->

## Overview

A wiki is the primary organizational unit in diffwiki: one remembered entry in `~/.diffwiki/wikis.json` (schema version 2) backed by exactly one Git repository (or a subdirectory inside a monorepo). Every article inside a wiki is a directory (`<slug>/index.md` or `index.mdx`) with colocated metadata under `<slug>/.meta/`, and wiki-wide metadata lives under `<wiki-root>/.meta/`. Contribution write policies (`contributions` and `learning`) are always read from protected `origin/<defaultBranch>:diffwiki.yaml`, never from untrusted working trees or PR branches.

## Requirements

- Every wiki records a stable `id`, URL-safe `slug` (no `.`), `source` (`local` or `remote` + optional `remoteUrl`/`forge`/`defaultBranch`), content `path`, `repoRoot`, normalized `subPath`, `managed` flag, and cached `writable` state.
- Remote and local discovery checks single-path `diffwiki.yaml` first (`path` defaults to `.`), falls back to `docs/`, and rejects repositories with neither (`WikiSourceNotFoundError`).
- Two wikis from different subpaths in the same monorepo register independently (`id = <repoId>:<subPath>`), while adding the same repo+subpath twice throws `WikiAlreadyAddedError`.
- Linked Git worktrees are refused for user registration (`WorktreeNotAllowedError`), except internal Diffwiki-managed worktrees under `~/.diffwiki/wikis/<slug>/worktrees/<branch-slug>`.
- Editability combines forge push permission (`ForgeAdapter.canPush()`) with the optional `contributions` allowlist (`mode`, `contributors`, `teams`, `allowForkPrs`) read from `origin/<defaultBranch>:diffwiki.yaml`, defaulting to read-only (`writable: false`) when unauthenticated, unsupported, or denied by policy.
- `removeWiki` is unregister-only by default. `--delete-clone` deletes only managed `wikis/<slug>/repo`, rejects dirty/unpushed clones unless `--force`, and never deletes user checkouts or `personal`.
- Structured learning records (`<slug>/.meta/META.md`, `<slug>/.meta/records/*.md`) are Git-tracked; raw transcripts and attachments stay Git-ignored (`**/.meta/local/`, `**/.meta/attachments/`) in `SYNC_GITIGNORE_ENTRIES`.
- `diffwiki doctor` inspects GitHub repository Rulesets (`main`, `learning/**`) and `.github/CODEOWNERS` alignment via `inspectRepoGovernance()` and flags misconfigurations (for example `learning/**` missing `non_fast_forward` or `main` missing `delete_branch_on_merge`).
- Built-in SemVer migrations chain automatically in ascending `toVersion` order: `first-class-wikis` (`0.0.0 -> 0.24.0`) followed by `article-dirs-and-colocated-meta` (`0.24.0 -> 0.27.0`).

## Design

```mermaid
flowchart LR
  Add["diffwiki add / init / UI Git URL"] --> Discover["wikis.ts: discoverWikiInRepo"]
  Discover -->|"diffwiki.yaml else docs/"| Identity["id = repoId + ':' + subPath"]
  Identity --> Perm["ForgeAdapter.canPush()"]
  Perm --> Policy["project.ts: readProtectedProjectConfig(origin/main)"]
  Policy --> Eval["evaluateContributionAccess()"]
  Eval --> Reg["~/.diffwiki/wikis.json (v2)"]
  Reg --> Consumers["CLI + SvelteKit UI + Static Export"]
  Reg --> Gov["doctor.ts: inspectRepoGovernance()"]
```

## Storage Layout

```text
~/.diffwiki/
├── wikis.json                            # schema version 2 registry
├── config.json                           # version (0.27.0), appliedMigrations, assetChecksums, defaultWiki, defaultSearch, editor, showSystem, syncUser
└── wikis/
    └── <slug>/
        ├── repo/                         # managed clone (when managed: true)
        │   ├── .gitignore                # ignores **/.meta/local/ and **/.meta/attachments/
        │   ├── diffwiki.yaml             # path, contributions policy, learning config
        │   ├── .meta/                    # wiki-wide metadata (META.md, records/, local/, attachments/)
        │   └── <topic>/<article>/
        │       ├── index.md              # article content (or index.mdx)
        │       └── .meta/                # article-scoped metadata (tracked records/ + ignored local/)
        ├── worktrees/                    # managed linked worktrees per learning/<topic> or branch
        │   └── <branch-slug>/
        └── meta/                         # retained legacy pre-0.27.0 mirror (read-only archive if migrated)
```

### Interfaces and Contracts

#### `diffwiki-core` — Policy, Governance & Migrations

| Export | Signature | Runtime | Usage |
| --- | --- | --- | --- |
| `readProtectedProjectConfig` | `(repoRoot: string, opts?: ReadProtectedConfigOptions) => Promise<ProjectConfig \| undefined>` | Node | Read `diffwiki.yaml` strictly from `origin/<defaultBranch>` (falling back to `<defaultBranch>`) via `git show` |
| `evaluateContributionAccess` | `(config: ProjectConfig \| undefined, opts: EvaluateContributionAccessOptions) => ContributionAccessResult` | Node | Evaluate `contributions` mode (`forge-permissions` \| `allowlist`), contributors, teams, and `allowForkPrs` |
| `checkWikiWritePolicy` | `(entry: WikiEntry, opts?: CheckWritableOptions) => Promise<ContributionAccessResult>` | Node | Combine cached/live forge push access with protected `diffwiki.yaml` contribution policy |
| `inspectRepoGovernance` | `(repoRoot: string, forge: ForgeAdapter, defaultBranch?: string) => Promise<Diagnostic[]>` | Node | Inspect GitHub Rulesets (`main`, `learning/**`), `delete_branch_on_merge`, and `.github/CODEOWNERS` alignment |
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
| `WikiReadOnlyError` | Article/draft write, tag edit, publish, editor open, or explicit push targets a read-only or policy-denied wiki |
| `WorktreeNotAllowedError` | Local registration runs inside a user-created linked Git worktree (internal managed worktrees are permitted) |
| `LegacyMigrationRequiredError` | Home needs one or more pending SemVer migrations (`0.0.0 -> 0.24.0 -> 0.27.0`) |
| `HomeVersionTooNewError` | `config.json` version is newer than the running CLI |
| `ChecksumVerificationError` | Copy-only or rewrite verification fails byte count or SHA-256 check |
| `TargetConflictError` | Migration target already exists (e.g. both `<slug>.md` and `<slug>/index.md`) |
| `DirtyWikiCloneError` | `--delete-clone` targets a managed clone with uncommitted or unpushed changes without `--force` |

## References

- [ADR-0001: Git-native sync & publishing](../../adr/0001-git-sync-and-publishing/ADR.md)
- [Wiki discovery & registry](../../libs/diffwiki-core/src/wikis.ts)
- [Protected config & policy evaluation](../../libs/diffwiki-core/src/project.ts)
- [Forge adapter & push checks](../../libs/diffwiki-core/src/forge.ts)
- [Governance diagnostics](../../libs/diffwiki-core/src/doctor.ts)
- [SemVer migration runner](../../libs/diffwiki-core/src/migrate.ts)
- [Source metadata architecture](./source-metadata.md)
- [Static site generation](./static-site-generation.md)
