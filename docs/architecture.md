# Architecture

> Diffwiki is a Git-native knowledge base (Apache-2.0). Each wiki maps directly to one Git repository (or a subdirectory inside one), powered by a Premise/Bun workspace, a Commander CLI, modular search & graph libraries, and a SvelteKit 2 + Svelte 5 web app with an embedded Hono API.

## Overview

Every remembered wiki is recorded in `~/.diffwiki/wikis.json` (schema v2) as a `WikiEntry` (`id`, `slug`, `source`, `path`, `repoRoot`, `subPath`, `managed`, `writable`). Articles live in directories (`<slug>/index.md` or `index.mdx`) with colocated provenance under `<slug>/.meta/` (Git-tracked `records/`, `artifacts/`, and `META.md`; Git-ignored `local/` and `attachments/`). Managed remote clones and managed branch worktrees live under `~/.diffwiki/wikis/<slug>/{repo,worktrees}`. `DIFFWIKI_HOME` overrides `~/.diffwiki` for local development and test isolation.

## Workspace Layout

```mermaid
flowchart TD
  CLI["apps/diffwiki (Commander CLI)"] --> Core["libs/diffwiki-core"]
  CLI --> Search["libs/diffwiki-search"]
  CLI --> TsInstall["libs/tsinstall"]
  Wiki["apps/wiki (SvelteKit 2 + Hono /api)"] --> Core
  Wiki --> Graph["libs/diffwiki-graph"]
  Wiki --> Search
  Wiki --> UI["libs/ui (@diffwiki/ui)"]
  Graph --> Core
  Search --> Core
  Core --> TsUtils["libs/tsutils (@diffwiki/tsutils)"]
  Search --> TsUtils
  TsInstall --> TsUtils
```

Managed by Premise (`premise.yaml`) with Bun workspaces and per-project `mise.toml` tasks:

- **`libs/diffwiki-core`** — pure Node.js domain library owning home state, SemVer migrations, wiki discovery, protected `origin/main:diffwiki.yaml` write policies, article & `.meta/` storage, checkout-free version history, managed linked worktrees, rolling `learning/<topic>` PRs, single-page `publish/<slug>` PRs + reconciliation, rendering, static-site builders, linting, and local `doctor()` checks.
- **`libs/diffwiki-search`** — provider-based search library (`native` browser-safe BM25, bundled `@vscode/ripgrep` + in-process `fzf`, optional `qmd` semantic/hybrid search) with wiki and prefix filtering.
- **`libs/diffwiki-graph`** — knowledge-graph construction, publishable static-export filtering, deterministic precomputed `d3-force` layouts (`diffwiki-graph/server`), and browser-safe neighbourhood slicing & O(E) projection (`diffwiki-graph/client`).
- **`libs/tsutils`** (`@diffwiki/tsutils`) — private generic TypeScript utilities (`fsx`, `processx`, `semver`, `migrations`, `logx`, `slug`).
- **`libs/tsinstall`** (`@diffwiki/tsinstall`) — private CLI installer, shim detection, and package-manager update helpers.
- **`libs/ui`** (`@diffwiki/ui`) — pure Svelte 5 UI primitives (`NavTree`, `ForceGraph`, `HtmdEditor`, `DiffwikiMark`, etc.) kept free of domain, router, and transport imports; reuses `@cloudvoyant/helical-ui` / `@cloudvoyant/helical-svelte`.
- **`apps/diffwiki`** — Commander CLI exposing wiki (`list`, `add`, `init`, `rename`, `remove`, `refresh`, `edit`), `draft`, `article`, `tags`, `link`/`pull`/`push`/`sync`/`status`, `search`, `lint`, `meta`, `context`, `templates`, `config`, `site`, `ui`, `migrate`, `update`, and `doctor` commands.
- **`apps/wiki`** (`diffwiki-app`) — SvelteKit 2 + Svelte 5 SSR & static-export web application with HTMD graphical in-browser editing, wiki display-name renaming, and a composable Hono `/api/*` server (`createApiApp`) supporting hosted DI hooks.
- **`e2e/`** (`e2e/cli/`, `e2e/wiki/`, shared fixtures in `e2e/shared/`) — CLI and Playwright Chromium browser end-to-end suites, running GitHub sync & ruleset scenarios deterministically from committed recordings in CI and live against `difflab-io/diffwiki-e2e` via `mise run e2e:live`.

## Component Architecture Docs

### Apps

- [`cli`](architecture/cli.md) (`apps/diffwiki`) — Commander command families, `withErrors()` home guard, `diffwiki-app` launcher, UI daemon lifecycle, static export runner, and self-update orchestration.
- [`app`](architecture/app/index.md) (`apps/wiki`) — SvelteKit 2 + Svelte 5 routes, Hono `/api/*` contracts, hosted DI hooks, `/meta` provenance, and version history:
  - [App Shell & Layout](architecture/app/app-shell.md) — three-column responsive layout and tokens.
  - [Static Site Generation](architecture/app/static-site-generation.md) — compile-time `IS_STATIC` seam, precomputed `_data/*.json`, and prerendering.

### Libraries

- [`diffwiki-core`](architecture/diffwiki-core/index.md) — core domain library overview and per-module docs:
  - Config, store & user: [`config/`](architecture/diffwiki-core/config.md), [`store/`](architecture/diffwiki-core/store.md), [`user.ts` (`UserService`)](architecture/diffwiki-core/user.md)
  - Sync & publishing: [`drafts/`](architecture/diffwiki-core/drafts.md), [`sync.ts`](architecture/diffwiki-core/sync.md), [`forge.ts`](architecture/diffwiki-core/forge.md)
  - History & metadata: [`history.ts`](architecture/diffwiki-core/history.md), [`meta.ts` & `templates.ts`](architecture/diffwiki-core/meta.md)
  - Content & rendering: [`render.ts`](architecture/diffwiki-core/render.md), [`site.ts` & `browse.ts`](architecture/diffwiki-core/site.md), [`articles.ts` & `frontmatter.ts`](architecture/diffwiki-core/articles.md), [`lint.ts`](architecture/diffwiki-core/lint.md)
  - Wikis & ops: [`wikis.ts`](architecture/diffwiki-core/wikis.md), [`doctor.ts`](architecture/diffwiki-core/doctor.md)
- [`diffwiki-search`](architecture/diffwiki-search.md) — `defineSearchProvider()`, native BM25, `ripgrep`, `qmd`, and `search-index.json`.
- [`diffwiki-graph`](architecture/diffwiki-graph/index.md) — server graph construction & precomputed layouts, plus client projection and UI.
- [`ui`](architecture/ui.md) (`@diffwiki/ui`) — pure Svelte 5 presentational primitives (`NavTree`, `Breadcrumbs`, `TableOfContents`, `ForceGraph`, `HtmdEditor`, `DiffwikiMark`, `CyclingText`).
- [`tsutils`](architecture/tsutils.md) (`@diffwiki/tsutils`) — generic isomorphic, server, and client TypeScript utilities.
- [`tsinstall`](architecture/tsinstall.md) (`@diffwiki/tsinstall`) — CLI installer and shim management.

## Concept & Usage Guides

- [User Guide](user-guide/index.md) — getting started, wikis, drafts & publishing, source metadata, CLI, and local web UI.
- [Agent Skills](agent-skills.md) — `dw-*` skill workflow, authoring templates, and vendored references.
- [ADR-0001: Git-native sync & publishing](../adr/0001-git-sync-and-publishing/ADR.md) — architectural decisions for branches, policies, and Apache-2.0 licensing.
