# `diffwiki-core`: software architecture

## Overview

`diffwiki-core` (`libs/diffwiki-core`, Apache-2.0) is the pure Node.js domain library shared by the `diffwiki` CLI (`apps/diffwiki`), the SvelteKit web server (`apps/wiki`), `diffwiki-search`, and `diffwiki-graph`. It owns home state, SemVer migrations, wiki registration, protected contribution policies, article and `.meta/` storage, checkout-free Git history, managed worktrees, rolling `learning/<topic>` PRs, single-page `publish/<slug>` PRs, rendering, site builders, linting, and local installation diagnostics.

Non-goals: search backends live in `libs/diffwiki-search`, link-graph algorithms live in `libs/diffwiki-graph`, HTTP route wiring lives in `apps/wiki`, and generic non-domain TypeScript utilities live in `@diffwiki/tsutils`.

## Requirement

### Functional

- Bootstrap `~/.diffwiki` safely, enforce home schema currency before mutations, and chain versioned SemVer migrations with rollback protection.
- Register local and remote Git repositories (or monorepo subpaths) as first-class wikis and authorize writes against forge permissions plus protected `origin/<defaultBranch>:diffwiki.yaml`.
- Store directory-based articles (`<slug>/index.md`) alongside split Git-tracked and Git-ignored `.meta/` provenance records and artifacts.
- Read published articles, rename-safe commit history, historical `.meta/records/`, and `.meta/artifacts/` directly from Git refs without changing the local checkout.
- Manage personal drafts (`user/<username>`), topic-isolated rolling `learning/<topic>` PRs in managed linked worktrees, and single-page `publish/<slug>` PRs with post-publish reconciliation.
- Render Markdown articles and provenance records, build navigation trees and page payloads for live and static hosts, lint articles, and run local home health checks.

### Non-Functional

- Reliability: protect shared `learning/*` branches against force-pushes, guard concurrent draft writes with `baseSha` optimistic concurrency, and verify migration copies with SHA-256 digests.
- Isolation: keep library logging passive through LogTape (`getLogger`) so host applications configure sinks and keep CLI stdout clean.
- Security: read contribution allowlists exclusively from protected `origin/<defaultBranch>:diffwiki.yaml`, block path traversal and symlinks in `.meta/`, and keep raw transcripts excluded from Git history.
- Packaging: publish self-contained ESM, CJS, and `.d.ts` outputs under Apache-2.0 with private `@diffwiki/tsutils` bundled via `tsup` `noExternal`.

## Design

### Components and Responsibilities

Every production module in `libs/diffwiki-core/src/` has its own component box below with direct import/call edges:

```mermaid
flowchart TD
  subgraph SyncPub["Sync, Drafts & Publishing"]
    publish["publish.ts"]
    learningPr["learning-pr.ts"]
    sync["sync.ts"]
    worktrees["worktrees.ts"]
    forge["forge.ts"]
  end

  subgraph HistoryMeta["History, Git & Metadata"]
    history["history.ts"]
    git["git.ts"]
    meta["meta.ts"]
    templates["templates.ts"]
  end

  subgraph ContentSite["Content, Rendering & Site"]
    site["site.ts"]
    browse["browse.ts"]
    render["render.ts"]
    articles["articles.ts"]
    frontmatter["frontmatter.ts"]
    lint["lint.ts"]
    edit["edit.ts"]
    select["select.ts"]
  end

  subgraph Services["DI Services & Schemas (defineService)"]
    configSvc["config/ (ConfigService + schema)"]
    storeSvc["store/ (StoreService + schema)"]
    userSvc["services/user.ts (UserService)"]
    domainSvcs["services/{wiki,history,draft,publish,sync,index}.ts"]
  end

  subgraph WikisPolicy["Wikis, Policy & Ops"]
    wikis["wikis.ts"]
    repo["repo.ts"]
    registry["registry.ts"]
    project["project.ts"]
    doctor["doctor.ts"]
    migrate["migrate.ts"]
    home["home.ts"]
    config["config.ts"]
  end

  subgraph Foundations["Shared Foundations"]
    paths["paths.ts"]
    errors["errors.ts"]
    types["types.ts"]
    logger["logger.ts"]
  end

  publish --> learningPr
  publish --> worktrees
  publish --> forge
  publish --> git
  publish --> render
  publish --> project
  publish --> wikis
  publish --> frontmatter

  learningPr --> worktrees
  learningPr --> forge
  learningPr --> git
  learningPr --> meta
  learningPr --> project
  learningPr --> wikis
  learningPr --> frontmatter
  learningPr --> config

  sync --> learningPr
  sync --> forge
  sync --> git
  sync --> wikis
  sync --> registry
  sync --> frontmatter
  sync --> config

  worktrees --> forge
  worktrees --> git
  worktrees --> paths

  history --> git
  history --> render
  history --> frontmatter
  history --> wikis
  history --> forge

  git --> forge
  meta --> wikis
  templates --> config
  templates --> frontmatter
  templates --> paths

  site --> browse
  site --> render
  site --> git
  site --> repo
  site --> project
  site --> wikis

  browse --> frontmatter
  browse --> wikis
  articles --> wikis
  articles --> frontmatter
  articles --> meta
  articles --> config
  lint --> frontmatter
  lint --> repo
  lint --> wikis
  edit --> browse
  edit --> config
  edit --> repo
  edit --> wikis

  wikis --> repo
  wikis --> registry
  wikis --> project
  wikis --> forge
  wikis --> git
  wikis --> worktrees
  wikis --> config
  wikis --> paths

  repo --> git
  repo --> project
  repo --> registry
  registry --> config
  registry --> meta
  registry --> migrate
  registry --> paths
  project --> git
  project --> forge
  project --> migrate
  configSvc --> config
  configSvc --> project
  storeSvc --> home
  storeSvc --> migrate
  storeSvc --> registry
  storeSvc --> articles
  storeSvc --> meta
  userSvc --> configSvc
  userSvc --> project
  userSvc --> forge
  domainSvcs --> userSvc
  domainSvcs --> wikis
  domainSvcs --> history
  domainSvcs --> learningPr
  domainSvcs --> publish
  domainSvcs --> sync
  doctor --> config
  doctor --> migrate
  doctor --> registry
  doctor --> templates
  doctor --> paths
  home --> config
  home --> migrate
  home --> paths
  migrate --> config
  migrate --> paths
  config --> registry
  config --> paths
```

### Data and Control Flow

```mermaid
sequenceDiagram
  participant Caller as CLI / Web Service
  participant Guard as migrate.ts (assertHomeCurrent)
  participant Domain as Core Module
  participant Git as git.ts / forge.ts
  Caller->>Guard: assertHomeCurrent()
  Guard-->>Caller: HomeVersionStatus (or throws LegacyMigrationRequiredError)
  Caller->>Domain: Invoke domain operation
  Domain->>Git: git show / log / commit-tree / gh api
  Git-->>Domain: Typed result or DiffwikiError subclass
  Domain-->>Caller: Domain payload (no stdout side effects)
```

### Interfaces and Contracts

Package subpaths (`libs/diffwiki-core/package.json`, Node only):

- `diffwiki-core` (`src/index.ts`) — full domain barrel including services, config, and store exports.
- `diffwiki-core/config` (`src/config/index.ts`) — `ConfigService` and configuration schema validators.
- `diffwiki-core/store` (`src/store/index.ts`) — `StoreService`, home paths, and registry schemas.
- `diffwiki-core/services` (`src/services/index.ts`) — `createCoreServices()`, `UserService`, `CoreWikiService`, `HistoryService`, `CoreDraftService`, `PublishService`, and `SyncService`.

#### Module Architecture Docs

##### Modular Services, Config & Store
- [`config/`, `store/` & `services/`](services.md) — `defineService()` container (`createCoreServices`), `ConfigService`, `StoreService`, `UserService` (identities, abilities, and repository policy checks), and domain services.

##### Sync, Drafts & Publishing
- [`publish.ts`](publish.md) — single-page `publish/<slug>` tree extraction, PR merge, and draft reconciliation.
- [`learning-pr.ts`](learning-pr.md) — `DraftSelector` resolution, rolling `learning/<topic>` PRs, `baseSha` concurrency, and discard.
- [`sync.ts`](sync.md) — personal-branch `link`, `pull`, `push`, `sync`, and `status` across one or all wikis.
- [`worktrees.ts`](worktrees.md) — managed linked worktrees under `wikis/<slug>/worktrees/`.
- [`forge.ts`](forge.md) — `ForgeAdapter`, `GitHubForge`, Git URL parsing, and `CommandRunner`.

##### History, Git & Metadata
- [`history.ts`](history.md) — rename-safe `git log --follow`, historical `.meta/records/`, and `.meta/artifacts/`.
- [`git.ts`](git.md) — checkout-free `git show` / `git ls-tree` / `git rev-parse` and SHA-keyed timestamp cache.
- [`meta.ts` & `templates.ts`](meta.md) — split Git-tracked vs local `.meta/`, deprecation, `META.md` indexing, and bundled templates.

##### Content, Rendering & Site
- [`render.ts`](render.md) — eval-free Shiki Markdown rendering, `/meta` link & `../artifacts/` rewriting, and `extractArticleLinks`.
- [`site.ts`, `browse.ts` & `select.ts`](site.md) — navigation trees, `resolvePage()`, and static-export wiki selection.
- [`articles.ts`, `frontmatter.ts` & `edit.ts`](articles.md) — directory article CRUD, YAML frontmatter patching, and editor resolution.
- [`lint.ts`](lint.md) — article formatting and token-budget validation.

##### Wikis, Policy & Operations
- [`wikis.ts`](wikis.md) — wiki registration, URL opening, refresh, safe removal, and write guards.
- [`repo.ts` & `registry.ts`](repo-and-registry.md) — `diffwiki.yaml` vs `docs/` discovery, `<repoId>:<subPath>` identity, and `wikis.json` v2.
- [`project.ts`](project.md) — `diffwiki.yaml` parsing, protected `origin/main` reads, and `contributions` policy evaluation.
- [`migrate.ts` & `migrations/*`](migrate.md) — SemVer home version checks and chained rollback-safe migrations.
- [`doctor.ts`](doctor.md) — local-only home, registry, path, and template health diagnostics.
- [`home.ts`, `config.ts`, `paths.ts`, `logger.ts`, `errors.ts`, `types.ts`](home-and-config.md) — home bootstrap, atomic config, paths, passive logging, and `DiffwikiError` hierarchy.

## Implementation

### Build and Dependency Boundaries

- Built with `tsup` (`libs/diffwiki-core/tsup.config.ts`) to ESM, CJS, and `.d.ts`.
- Private `@diffwiki/tsutils` is bundled via `noExternal` so published tarballs carry zero private workspace dependencies.
- `diffwiki-core` never imports `diffwiki-graph`, `diffwiki-search`, `apps/wiki`, or `apps/diffwiki`.

## References

- [ADR-0001: Git-native sync & publishing](../../../adr/0001-git-sync-and-publishing/ADR.md)
- [`cli` (`apps/diffwiki`) Architecture](../cli.md)
- [`app` (`apps/wiki`) Architecture](../app/index.md)
- [`diffwiki-graph` Architecture](../diffwiki-graph/index.md)
- [`diffwiki-search` Architecture](../diffwiki-search.md)
- [`ui` (`@diffwiki/ui`) Architecture](../ui.md)
- [`tsutils` (`@diffwiki/tsutils`) Architecture](../tsutils.md)
- [User Guide](../../user-guide/index.md)
