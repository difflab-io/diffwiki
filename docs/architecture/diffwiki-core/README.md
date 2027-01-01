# `diffwiki-core`: software architecture

## Overview

`diffwiki-core` (`libs/diffwiki-core`, Apache-2.0) is the pure Node.js domain library shared by the `diffwiki` CLI (`apps/diffwiki`), the SvelteKit web server (`apps/wiki`), and sibling packages (`diffwiki-search`, `diffwiki-graph`). It owns local home state, wiki registration, protected contribution policies, article and `.meta/` storage, checkout-free Git history, managed worktrees, rolling `learning/<topic>` PRs, single-page `publish/<slug>` publishing, rendering, static-site builders, linting, and local installation diagnostics.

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

```mermaid
flowchart TD
  Hosts["Host apps: apps/diffwiki, apps/wiki, diffwiki-search, diffwiki-graph"] --> Index["src/index.ts (public barrel)"]

  Index --> Storage["Wikis & Storage<br/>home, config, migrate, registry, repo, wikis, project, governance, articles, doctor"]
  Index --> Sync["Sync & Publishing<br/>sync, learning-pr, publish, worktrees, forge"]
  Index --> History["History & Metadata<br/>history, git, meta, templates"]
  Index --> Render["Rendering & Site<br/>render, browse, site, select, lint, frontmatter, edit"]

  Sync --> Storage
  Sync --> History
  Sync --> Render
  History --> Storage
  History --> Render
  Render --> Storage
  Render --> History

  Storage --> Shared["Shared foundations<br/>types, errors, paths, logger, @diffwiki/tsutils"]
  Sync --> Shared
  History --> Shared
  Render --> Shared
```

- **Wikis & Storage** ([`wikis-and-storage.md`](wikis-and-storage.md)): home lifecycle, `config.json` & `wikis.json` (v2), SemVer migrations, Git wiki discovery, protected `diffwiki.yaml` policy evaluation, remote repo governance inspection, article directory CRUD, and local `doctor()` checks.
- **Sync & Publishing** ([`sync-and-publishing.md`](sync-and-publishing.md)): personal-branch Git sync (`pull`/`push`/`sync`/`status`), `DraftSelector` resolution, managed linked worktrees, append-only rolling `learning/<topic>` PRs, `GIT_INDEX_FILE` single-page `publish/<slug>` PRs with reconciliation, and `ForgeAdapter`.
- **History & Metadata** ([`history-and-metadata.md`](history-and-metadata.md)): checkout-free `git show` / `git ls-tree` / `git log --follow`, SHA-keyed timestamp and revision caches, historical `.meta/records/` and `.meta/artifacts/` reads, colocated `.meta/` record allocation and deprecation, and bundled template lifecycle.
- **Rendering & Site** ([`rendering-and-site.md`](rendering-and-site.md)): Shiki/Markdown rendering, `/meta` relative-link and `../artifacts/` URL rewriting, navigation tree and `resolvePage()` builders, static-export wiki selection, article linting, frontmatter patching, and editor launching.

### Data and Control Flow

```mermaid
sequenceDiagram
  participant Caller as CLI / Web Service
  participant Guard as migrate.ts (assertHomeCurrent)
  participant Domain as Core Submodule
  participant Git as git.ts / forge.ts
  Caller->>Guard: assertHomeCurrent()
  Guard-->>Caller: HomeVersionStatus (or throws LegacyMigrationRequiredError)
  Caller->>Domain: Invoke domain operation
  Domain->>Git: git show / log / commit-tree / gh api
  Git-->>Domain: Typed result or DiffwikiError subclass
  Domain-->>Caller: Domain payload (no stdout side effects)
```

Every state-reading or state-mutating entrypoint checks home version currency (via `assertHomeCurrent()` inside `readRegistry()`), operates on typed `WikiEntry` records, delegates shell/forge execution through injectable `CommandRunner` and `ForgeAdapter` seams, and throws typed `DiffwikiError` subclasses (`errors.ts`) so CLI and HTTP layers map failures cleanly.

### Interfaces and Contracts

#### Submodule Documentation Map

| Submodule Doc | Covered Source Files | Primary Responsibility |
| --- | --- | --- |
| [Wikis & Storage](wikis-and-storage.md) | `home.ts`, `config.ts`, `migrate.ts`, `migrations/*`, `registry.ts`, `repo.ts`, `wikis.ts`, `project.ts`, `governance.ts`, `articles.ts`, `doctor.ts` | Home bootstrap, migrations, wiki registry, write policy, governance inspection, article CRUD, local doctor |
| [Sync & Publishing](sync-and-publishing.md) | `sync.ts`, `learning-pr.ts`, `publish.ts`, `worktrees.ts`, `forge.ts` | Personal branch sync, managed worktrees, rolling `learning/*` PRs, single-page publish + reconciliation, forge adapter |
| [History & Metadata](history-and-metadata.md) | `history.ts`, `git.ts`, `meta.ts`, `templates.ts` | Checkout-free Git readers, rename-safe page history, colocated `.meta/` records & artifacts, templates |
| [Rendering & Site](rendering-and-site.md) | `render.ts`, `browse.ts`, `site.ts`, `select.ts`, `lint.ts`, `frontmatter.ts`, `edit.ts` | Markdown/Shiki rendering, link extraction & `/meta` rewriting, page/nav builders, export selection, linting |

#### Package Subpaths

| Subpath | Entrypoint | Runtime | Usage |
| --- | --- | --- | --- |
| `diffwiki-core` | `src/index.ts` | Node | Primary domain API for CLI, `apps/wiki` server, `diffwiki-search`, and `diffwiki-graph/server` |

## Implementation

### Build and Dependency Boundaries

- Built with `tsup` (`libs/diffwiki-core/tsup.config.ts`) to ESM, CJS, and `.d.ts`.
- Private `@diffwiki/tsutils` is declared in `devDependencies` and bundled via `noExternal` so published npm tarballs have zero private workspace dependencies.
- `diffwiki-core` never imports `diffwiki-graph`, `diffwiki-search`, `apps/wiki`, or `apps/diffwiki` (strict acyclic dependency DAG).
- Every production module uses `// types`, `// api`, and `// helpers` 80-column sections and keeps cyclomatic complexity bounded.

### Error Hierarchy (`errors.ts`)

All operational errors extend `DiffwikiError` so CLI `withErrors()` and `apps/wiki` Hono error middleware map domain failures deterministically without fragile string matching (for example `WikiNotFoundError` → 404, `WikiReadOnlyError` → 403, `DraftConflictError` → 409, `LegacyMigrationRequiredError` → 503).

## References

- [ADR-0001: Git-native sync & publishing](../../../adr/0001-git-sync-and-publishing/ADR.md)
- [`cli` (`apps/diffwiki`) Architecture](../cli.md)
- [`app` (`apps/wiki`) Architecture](../app/README.md)
- [`diffwiki-graph` Architecture](../diffwiki-graph/README.md)
- [`diffwiki-search` Architecture](../diffwiki-search.md)
- [`ui` (`@diffwiki/ui`) Architecture](../ui.md)
- [`tsutils` (`@diffwiki/tsutils`) Architecture](../tsutils.md)
- [User Guide](../../user-guide/README.md)
