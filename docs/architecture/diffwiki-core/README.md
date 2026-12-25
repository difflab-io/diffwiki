# `diffwiki-core` — software architecture

## Overview

`diffwiki-core` (`libs/diffwiki-core`, Apache-2.0) is the domain library powering both the `diffwiki` CLI (`apps/diffwiki`) and the SvelteKit web app (`apps/wiki`). It owns home initialization, `config.json` and `wikis.json` state, versioned migrations, article and colocated metadata storage, checkout-free version history, managed linked worktrees, topic-isolated rolling `learning/<topic>` PRs, single-page `publish/<slug>` PRs with post-publish reconciliation, Git sync, template seeding/refresh, linting, and `doctor` governance diagnostics. Generic filesystem, process, SemVer, and pipeline utilities are delegated to `@diffwiki/tsutils`.

## Requirement

### Functional

- FR1: Manage `~/.diffwiki` (or `$DIFFWIKI_HOME`) layout, atomic `config.json` / `wikis.json` persistence, and startup home-version guards.
- FR2: Run diffwiki-specific SemVer migration scripts via `@diffwiki/tsutils/migrations` and record `version` + `appliedMigrations` in `config.json`.
- FR3: Provide article CRUD, tracked vs local colocated `.meta/` management, checkout-free Git version history (`git log --follow`, `git show`, `.meta/records/` snapshots), frontmatter parsing, markdown rendering, and static site builders.
- FR4: Support Git-native editing and publishing: personal branch sync (`user/<username>` without unsolicited PRs), managed worktrees for rolling `learning/<topic>` PRs (fast-forward-safe, structured commit trailers, auto-close on empty discard), and single-page `publish/<slug>` PRs with post-publish reconciliation across `learning/*` and `user/*`.
- FR5: Evaluate write policies strictly from `origin/<defaultBranch>:diffwiki.yaml` and surface structured health/governance diagnostics through `doctor()` and `inspectRepoGovernance()` without mutating disk.

### Non-Functional

- NFR1: Library-only logging via LogTape (`getLogger`); never calls `configure()` so host apps control sinks and stdout cleanliness.
- NFR2: Publishable Apache-2.0 npm package (ESM + CJS + `.d.ts` via `tsup`) with private `@diffwiki/tsutils` bundled via `noExternal`.
- NFR3: Safe startup guards prevent older or newer CLIs from silently overwriting incompatible home data.

## Design

### Components and Responsibilities

```mermaid
flowchart TD
  Cli["apps/diffwiki (CLI)"] --> Core["libs/diffwiki-core"]
  Wiki["apps/wiki (SvelteKit + Hono /api)"] --> Core
  Core --> Home["home.ts / config.ts / migrate.ts"]
  Core --> Content["wikis.ts / project.ts / articles.ts / meta.ts / render.ts / browse.ts"]
  Core --> History["history.ts / git.ts (SHA-keyed cache)"]
  Core --> Drafts["worktrees.ts / learning-pr.ts / publish.ts / sync.ts / forge.ts"]
  Core --> Ops["templates.ts / lint.ts / doctor.ts"]
  Home --> TsUtils["@diffwiki/tsutils (bundled)"]
```

- `home.ts`, `config.ts`, `migrate.ts`: home bootstrap, atomic config store, startup `assertHomeCurrent()` guard, and SemVer migration runner.
- `wikis.ts`, `project.ts`, `registry.ts`, `articles.ts`, `meta.ts`: wiki discovery/registration, protected `origin/main:diffwiki.yaml` policy evaluation, `<slug>/index.md` CRUD, and Git-tracked vs local `.meta/` records.
- `history.ts`, `git.ts`: checkout-free rename-safe page history, historical `.meta/records/` snapshots, and SHA/ref-aware `timestampCache` with `invalidateTimestampCache()`.
- `worktrees.ts`, `learning-pr.ts`, `publish.ts`, `sync.ts`, `forge.ts`: managed linked worktrees under `wikis/<slug>/worktrees/`, `DraftSelector` resolution (`personal`, `learning`, `pr`, `branch`), fast-forward-safe rolling `learning/<topic>` PRs, single-page `publish/<slug>` extraction + reconciliation, and personal-branch sync.
- `render.ts`, `browse.ts`, `site.ts`, `select.ts`, `templates.ts`, `lint.ts`, `doctor.ts`: rendering, navigation trees, static-site builders, template lifecycle, article validation, and Ruleset/`CODEOWNERS` governance diagnostics.

### Data and Control Flow

Normal CLI commands and web API loaders pass through `assertHomeCurrent()` before reading `wikis.json` or writing state. Published page reads (`/api/doc/:wiki/*`, `diffwiki article history`) read strictly from the published ref (`origin/<defaultBranch>` or `<defaultBranch>`) via checkout-free `git show` / `git log --follow`, never mutating the user's checkout. Draft mutations (`/api/drafts/:wiki/*`, `diffwiki draft *`) resolve a `DraftSelector`, isolate non-default branches in managed linked worktrees, verify `baseSha` optimistic concurrency, and invalidate link-graph and timestamp caches on commit.

### Interfaces and Contracts

#### Subpath `diffwiki-core` — History & Checkout-Free Git (`history.ts`, `git.ts`)

| Export | Signature | Runtime | Usage |
| --- | --- | --- | --- |
| `resolvePublishedRef` | `(repoRoot: string, defaultBranch?: string) => Promise<string>` | Node | Resolve `origin/<defaultBranch>` or local `<defaultBranch>` / `HEAD` |
| `listPageHistory` | `(wiki: string, slug: string, opts?: ListPageHistoryOptions) => Promise<PageHistoryResult>` | Node | List rename-safe commits (`git log --follow`) with PR numbers and `.meta/` change badges |
| `readPageRevision` | `(wiki: string, slug: string, sha: string, opts?: ReadPageRevisionOptions) => Promise<PageRevisionResult>` | Node | Read `<slug>/index.md`, optional unified diff, and historical `.meta/records/*.md` at `sha` |
| `readPageAtRef` | `(wiki: string, slug: string, ref: string, opts?: ReadPageAtRefOptions) => Promise<PageAtRefResult>` | Node | Checkout-free read of `<slug>/index.md` + SHA at any Git ref |
| `invalidateHistoryCache` | `() => void` | Node | Clear memoized revision and tree caches |
| `invalidateTimestampCache` | `(pathOrRepoPrefix?: string) => void` | Node | Clear SHA/ref-aware file timestamp cache after commits/merges |
| `gitRevParse` | `(cwd: string, ref: string) => Promise<string \| undefined>` | Node | Resolve a ref to its full commit SHA |
| `gitShow` | `(cwd: string, revSpec: string) => Promise<string \| undefined>` | Node | Read a Git object (`<ref>:<path>`) without changing checkout |
| `gitLsTree` | `(cwd: string, ref: string, treePath?: string) => Promise<string[]>` | Node | List blob paths under `treePath` at `ref` |

#### Subpath `diffwiki-core` — Drafts, Managed Worktrees & Rolling Learning PRs (`worktrees.ts`, `learning-pr.ts`)

| Export | Signature | Runtime | Usage |
| --- | --- | --- | --- |
| `isManagedWorktreePath` | `(targetDir: string, home?: string) => boolean` | Node | Identify internal Diffwiki-managed worktrees under `wikis/<slug>/worktrees/` |
| `ensureManagedWorktree` | `(entry: WikiEntry, branch: string, opts?: EnsureWorktreeOptions) => Promise<string>` | Node | Create or reuse an isolated linked worktree for `branch` |
| `pruneManagedWorktree` | `(entry: WikiEntry, branch: string, opts?: PruneWorktreeOptions) => Promise<void>` | Node | Clean up a managed linked worktree and prune Git metadata |
| `resolveDraftRef` | `(entry: WikiEntry, selector?: DraftSelector, opts?: ResolveDraftRefOptions) => Promise<ResolvedDraftRef>` | Node | Map `personal` \| `learning` \| `pr` \| `branch` selector to branch, PR, and ref |
| `listDrafts` | `(wiki: string, opts?: ListDraftsOptions) => Promise<DraftListResult>` | Node | List personal drafts, open `learning/*` PRs, and overlapping slugs |
| `writeDraftArticle` | `(wiki: string, slug: string, opts: WriteDraftArticleOptions) => Promise<WriteDraftArticleResult>` | Node | Write `<slug>/index.md` on a scoped draft branch with `baseSha` conflict guard |
| `pushLearningTopic` | `(wiki: string, opts: PushLearningTopicOptions) => Promise<LearningPushResult>` | Node | Fast-forward-safe push to `learning/<topic>` with trailers and rolling PR upsert |
| `discardDraftArticle` | `(wiki: string, slug: string, opts?: DiscardDraftArticleOptions) => Promise<DiscardDraftResult>` | Node | Revert/remove `<slug>/` on a draft branch and auto-close PR if diff becomes empty |

#### Subpath `diffwiki-core` — Single-Page Publish & Forge (`publish.ts`, `forge.ts`)

| Export | Signature | Runtime | Usage |
| --- | --- | --- | --- |
| `publishPage` | `(wiki: string, slug: string, opts?: PublishPageOptions) => Promise<PublishPageResult>` | Node | Extract `<slug>/` via `GIT_INDEX_FILE` + `git commit-tree`, open/merge `publish/<slug>` PR, reconcile `learning/*` & `user/*` |
| `ForgeAdapter` | `interface` (`canPush`, `findOpenChangeRequest`, `listOpenChangeRequests`, `createChangeRequest`, `updateChangeRequest`, `closeChangeRequest`, `mergeChangeRequest`, `ensureFork`) | Node | Forge abstraction implemented by `GitHubForge` |

#### Web API & Hosted DI Hooks (`apps/wiki` `/api/*`)

| Route / Export | Contract | Runtime | Usage |
| --- | --- | --- | --- |
| `GET /api/doc/:wiki/:slug/history` | `?limit=&cursor=` → `200 PageHistoryResult` | Node (Hono) | Paginated rename-safe commit history on published `main` |
| `GET /api/doc/:wiki/:slug/revisions/:sha` | `?diff=` → `200 PageRevisionResult` | Node (Hono) | Historical article snapshot + `.meta/records/` at `sha` |
| `GET /api/drafts/:wiki` | `?slug=` → `200 DraftListResult` | Node (Hono) | Active personal and rolling learning drafts + overlap metadata |
| `GET /api/drafts/:wiki/*` | `?scope=&topic=&pr=&branch=` → `200 DraftReadResult` | Node (Hono) | Scoped draft markdown, `baseSha`, and branch/PR metadata |
| `PUT /api/drafts/:wiki/*` | `{ content, selector?, baseSha?, message? }` → `200` / `403` / `409` | Node (Hono) | Commit draft update with `baseSha` optimistic concurrency |
| `DELETE /api/drafts/:wiki/*` | `{ selector?, message? }` → `200 DiscardDraftResult` | Node (Hono) | Discard draft article (auto-closing empty learning PRs) |
| `POST /api/drafts/:wiki/*/publish` | `{ selector?, message? }` → `200 PublishPageResult` | Node (Hono) | Single-page publish PR + learning/personal reconciliation |
| `createApiApp(options?: ApiAppOptions)` | Optional `authMiddleware`, `resolveActor`, `forgeFactory`, `allowRemoteAutoClone` | Node (Hono) | Dependency-injection hooks for hosted integrations (such as Difflab) |

#### Other Subpaths

- `diffwiki-core/bm25`: browser-safe BM25 tokenizer and scorer.
- `diffwiki-core/plugin`: search plugin authoring SDK.

## Implementation

### Topic Sub-Documents

Detailed design notes for complex subsystems live alongside this overview under `docs/architecture/`:

- `docs/architecture/wikis.md` — wiki registry, `diffwiki.yaml` policy, governance diagnostics, and storage layout
- `docs/architecture/source-metadata.md` — colocated `.meta/` tracked learning records vs ignored local captures
- `docs/architecture/graph/server.md` — `libs/diffwiki-graph` wikilink graph construction and filtering
- `docs/architecture/search.md` — native BM25 and search provider integration
- `docs/architecture/static-site-generation.md` — static export pipeline

### Build and Publishing

Built with `tsup` (`src/index.ts`, `src/plugin.ts`, `src/bm25.ts`). Private `@diffwiki/tsutils` is declared in `devDependencies` and bundled via `noExternal` so published tarballs have zero private workspace dependencies.

## References

- [ADR-0001: Git-native sync & publishing](../../../adr/0001-git-sync-and-publishing/ADR.md)
- Source: `libs/diffwiki-core/src/`
- Generic utilities: `docs/architecture/tsutils.md`
- Monorepo overview: `docs/architecture.md`
