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
- Isolation: keep library logging passive via injected LogTape loggers (`@diffwiki/tsutils/service` and `@diffwiki/tsutils/logx`) so host applications configure sinks and keep CLI stdout clean.
- Security: read contribution allowlists exclusively from protected `origin/<defaultBranch>:diffwiki.yaml`, block path traversal and symlinks in `.meta/`, and keep raw transcripts excluded from Git history.
- Packaging: publish self-contained ESM, CJS, and `.d.ts` outputs under Apache-2.0 with private `@diffwiki/tsutils` bundled via `tsup` `noExternal`.

## Design

### Components and Responsibilities

Every production module in `libs/diffwiki-core/src/` has its own component box below with direct import/call edges:

```mermaid
flowchart TD
  subgraph SyncPub["Sync, Drafts & Publishing"]
    publish["publish.ts (PublishService)"]
    learningPr["drafts.ts (CoreDraftService)"]
    sync["sync.ts (SyncService)"]
    worktrees["worktrees.ts"]
    forge["forge.ts"]
  end

  subgraph HistoryMeta["History & Metadata"]
    history["history.ts (HistoryService)"]
    meta["meta.ts (MetaService)"]
    templates["templates.ts"]
  end

  subgraph ContentSite["Content, Rendering & Site"]
    site["site.ts"]
    browse["browse.ts"]
    render["render.ts"]
    articles["articles.ts (ArticleService)"]
    frontmatter["frontmatter.ts"]
    lint["lint.ts"]
  end

  subgraph StateIdentity["Config, Store & User"]
    configMod["config/ (ConfigService)"]
    storeMod["store/ (StoreService)"]
    userMod["user.ts (UserService)"]
  end

  subgraph WikisOps["Wikis, Discovery & Ops"]
    wikis["wikis.ts (CoreWikiService)"]
    repo["repo.ts"]
    doctor["doctor.ts"]
  end

  gitx["@diffwiki/tsutils/server/gitx"]

  publish --> learningPr
  publish --> worktrees
  publish --> forge
  publish --> gitx
  publish --> render
  publish --> configMod
  publish --> wikis
  publish --> frontmatter

  learningPr --> worktrees
  learningPr --> forge
  learningPr --> gitx
  learningPr --> meta
  learningPr --> configMod
  learningPr --> wikis
  learningPr --> frontmatter

  sync --> learningPr
  sync --> forge
  sync --> gitx
  sync --> wikis
  sync --> storeMod
  sync --> frontmatter
  sync --> configMod

  worktrees --> forge
  worktrees --> gitx
  worktrees --> storeMod

  history --> gitx
  history --> render
  history --> frontmatter
  history --> wikis
  history --> forge

  meta --> wikis
  templates --> configMod
  templates --> frontmatter
  templates --> storeMod

  site --> browse
  site --> render
  site --> gitx
  site --> repo
  site --> configMod
  site --> storeMod
  site --> wikis

  browse --> frontmatter
  browse --> wikis
  articles --> browse
  articles --> wikis
  articles --> frontmatter
  articles --> meta
  articles --> configMod
  articles --> repo
  articles --> storeMod
  lint --> frontmatter
  lint --> repo
  lint --> wikis

  wikis --> repo
  wikis --> storeMod
  wikis --> userMod
  wikis --> forge
  wikis --> gitx
  wikis --> worktrees
  wikis --> configMod
  wikis --> meta

  repo --> gitx
  repo --> configMod
  repo --> storeMod
  storeMod --> configMod
  userMod --> configMod
  userMod --> forge
  doctor --> configMod
  doctor --> storeMod
  doctor --> templates
```

### Data and Control Flow

```mermaid
sequenceDiagram
  participant Caller as CLI / Web Service
  participant Guard as store/migrate.ts (assertHomeCurrent)
  participant Domain as Core Module
  participant Git as tsutils/server/gitx & forge.ts
  Caller->>Guard: assertHomeCurrent()
  Guard-->>Caller: HomeVersionStatus (or throws LegacyMigrationRequiredError)
  Caller->>Domain: Invoke domain operation
  Domain->>Git: git show / log / commit-tree / gh api
  Git-->>Domain: Typed result or DiffwikiError subclass
  Domain-->>Caller: Domain payload (no stdout side effects)
```

### Interfaces and Contracts

Package subpaths (`libs/diffwiki-core/package.json`, Node only):

- `diffwiki-core` (`src/index.ts`) — full domain barrel including `createCoreServices()` and every co-located `defineService()` domain service.
- `diffwiki-core/config` (`src/config/index.ts`) — `ConfigService`, `config.json` / `diffwiki.yaml` I/O, and schema validators.
- `diffwiki-core/store` (`src/store/index.ts`) — `StoreService`, `~/.diffwiki` layout paths, bootstrap, `wikis.json` registry, and store migrations.

#### Composing Services (`createCoreServices`)

```ts
import { createLibLogger } from '@diffwiki/tsutils/logx';
import { createCoreServices } from 'diffwiki-core';

const core = createCoreServices({
  logger: createLibLogger('diffwiki', 'e2e'),
  forgeFactory: (remoteUrl) => myHostedForge(remoteUrl),
});

const identity = await core.user.resolveIdentity({ repoRoot });
const drafts = await core.drafts.list('eng', { fetch: true });
```

```ts
interface CoreServicesOptions {
  readonly resolveHome?: () => string;
  readonly runner?: CommandRunner;
  readonly forge?: ForgeAdapter;
  readonly forgeFactory?: (remoteUrl: string, runner: CommandRunner) => ForgeAdapter | null;
  readonly logger?: Logger;
  readonly config?: ConfigServiceApi;
  readonly store?: StoreServiceApi;
  readonly user?: UserServiceApi;
  readonly articles?: ArticleServiceApi;
  readonly meta?: MetaServiceApi;
}

interface CoreServices {
  readonly config: ConfigServiceApi;
  readonly store: StoreServiceApi;
  readonly user: UserServiceApi;
  readonly articles: ArticleServiceApi;
  readonly meta: MetaServiceApi;
  readonly wikis: CoreWikiServiceApi;
  readonly history: HistoryServiceApi;
  readonly drafts: CoreDraftServiceApi;
  readonly publish: PublishServiceApi;
  readonly sync: SyncServiceApi;
}

function createCoreServices(options?: CoreServicesOptions): CoreServices;
```

#### Module Architecture Docs

##### Config, Store & User
- [`config/`](config.md) — `ConfigService`, `config.json` atomic I/O, `diffwiki.yaml` reads/context, and schema validation.
- [`store/`](store.md) — `StoreService`, `~/.diffwiki` path layout, home bootstrap, `wikis.json` v2 registry, and SemVer store migrations.
- [`user.ts`](user.md) — `UserService` (Git/forge identities, wiki abilities, repository policy checks) and `evaluateContributionAccess()`.

##### Sync, Drafts & Publishing
- [`publish.ts`](publish.md) — single-page `publish/<slug>` tree extraction, PR merge, and draft reconciliation.
- [`drafts.ts`](drafts.md) — `CoreDraftService`, `DraftSelector` resolution, rolling `learning/<topic>` PRs, `baseSha` concurrency, and discard.
- [`sync.ts`](sync.md) — personal-branch `link`, `pull`, `push`, `sync`, and `status` across one or all wikis.
- [`worktrees.ts`](worktrees.md) — managed linked worktrees under `wikis/<slug>/worktrees/`.
- [`forge.ts`](forge.md) — `ForgeAdapter`, `GitHubForge`, Git URL parsing, and `CommandRunner`.

##### History & Metadata
- [`history.ts`](history.md) — rename-safe `git log --follow`, historical `.meta/records/`, and `.meta/artifacts/`.
- [`meta.ts` & `templates.ts`](meta.md) — split Git-tracked vs local `.meta/`, deprecation, `META.md` indexing, and bundled templates.
- Generic Git plumbing (`gitShow`, `gitLsTree`, `gitRevParse`, `fileTimestamps`, `cloneRepo`, `pullFastForward`) lives in [`@diffwiki/tsutils/server/gitx`](../tsutils.md).

##### Content, Rendering & Site
- [`render.ts`](render.md) — eval-free Shiki Markdown rendering, `/meta` link & `../artifacts/` rewriting, and `extractArticleLinks`.
- [`site.ts` & `browse.ts`](site.md) — navigation trees, `resolvePage()`, ephemeral preview seeding, and static-export wiki selection.
- [`articles.ts` & `frontmatter.ts`](articles.md) — `ArticleService`, directory article CRUD, YAML frontmatter patching, and CLI editor resolution.
- [`lint.ts`](lint.md) — article formatting and token-budget validation.

##### Wikis, Discovery & Ops
- [`wikis.ts`](wikis.md) — wiki registration, URL opening, refresh, safe removal, and write guards.
- [`repo.ts`](repo.md) — `diffwiki.yaml` vs `docs/` discovery, `<repoId>:<subPath>` identity, and CWD resolution.
- [`doctor.ts`](doctor.md) — local-only home, registry, path, and template health diagnostics.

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
