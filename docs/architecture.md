# Architecture

> diffwiki is a git-native knowledge base. Each wiki maps directly to one Git repository (or a subdirectory inside one), backed by a Premise/Bun workspace, a Commander CLI, subprocess search plugins, and a SvelteKit 2 + Svelte 5 web UI.

## Overview

Every remembered wiki is recorded in `~/.diffwiki/wikis.json` (schema version 2) as a `WikiEntry` (`id`, `slug`, `source`, `path`, `repoRoot`, `subPath`, `managed`, `writable`). Managed remote clones and per-wiki source metadata live under `~/.diffwiki/wikis/<slug>/{repo,meta}`. Topics are plain nested folders inside a wiki rather than separate wikis. `DIFFWIKI_HOME` overrides `~/.diffwiki` for test isolation.

## Workspace Layout

Managed by Premise (`premise.yaml`) with Bun workspaces and per-project `mise.toml` tasks:

- **`libs/diffwiki-core`** — plain Promise-based TypeScript library owning state, Git discovery, permission probing, per-wiki/batch sync, copy-only migration, article CRUD, rendering, graph building, static site builders, search/BM25, linting, metadata, and plugin hosting. Throws typed `DiffwikiError` subclasses.
- **`libs/diffwiki-qmd`** and **`libs/diffwiki-ripgrep`** — subprocess search plugins speaking the NDJSON stdin/stdout plugin protocol with `wikis[]`, `wiki`, and `prefix` filtering.
- **`libs/ui`** (`@diffwiki/ui`) — pure Svelte 5 UI primitives (`NavTree`, `DiffwikiMark`, `CyclingText`, etc.) kept free of domain, router, and transport imports; reuses `@cloudvoyant/helical-svelte` / `@cloudvoyant/helical-ui`.
- **`apps/diffwiki`** — Commander CLI exposing top-level wiki commands (`list`, `add`, `init`, `remove`, `refresh`, `edit`, `migrate`, `link`, `pull`, `push`, `sync`, `status`) plus `article`, `tags`, `search`, `lint`, `meta`, `context`, `templates`, `config`, `plugin`, `site`, `ui`, and `doctor`.
- **`apps/wiki`** (`diffwiki-app`) — SvelteKit 2 + Svelte 5 SSR & static-export web application (`@sveltejs/adapter-node`).
- **`e2e/wiki`** — Playwright Chromium browser suite testing live dev server, built production server, offline Git URL cloning, and static export parity, retaining debug logs and full-page screenshots under `e2e/outputs/wiki/`.

## Wiki Discovery, Permissions & Sync

```mermaid
flowchart LR
  Input["URL / Local Path / diffwiki.yaml"] --> Wikis["wikis.ts<br/>discover diffwiki.yaml else docs/"]
  Wikis --> Identity["id = repoId + ':' + subPath"]
  Wikis --> Forge["ForgeAdapter.canPush() (forge.ts)"]
  Forge --> GH["GitHubForge (gh api)"]
  Wikis --> Registry["~/.diffwiki/wikis.json (v2)"]
  Sync["sync.ts (per-wiki & batch)"] --> Git["git CLI in wiki.repoRoot"]
  Sync --> Forge
```

- **Discovery**: `discoverWikiInRepo` parses single-path `diffwiki.yaml` (`path` defaults to `.`) first, falls back to `docs/`, and throws `WikiSourceNotFoundError` when neither exists.
- **Editability**: local-only repos (`!remoteUrl`) cache `writable: true`. Remote repos query `ForgeAdapter.canPush()` (`gh api repos/{owner}/{repo} --jq '.permissions.push'`), caching `writable` and `writableCheckedAt`. Unauthenticated or unsupported forges default to `writable: false` (read-only). Writes, edits, and explicit pushes on read-only wikis throw `WikiReadOnlyError`.
- **Per-wiki and batch sync**: `pullAllWikis`, `pushAllWikis`, `syncAllWikis`, and `allWikisSyncStatus` run across all remembered remote wikis by default when `-w <slug>` is omitted. Batch push pushes only writable remote wikis with local changes and reports read-only/local-only wikis as skipped.
- **Copy-only migration (`migrate.ts`, `migrations/first-class-wikis.ts`)**: detects legacy v1 `registry.json`/`collections/` and blocks normal startup with `LegacyMigrationRequiredError`. `diffwiki migrate` (also run during `diffwiki update`) copies legacy global collections into `~/.diffwiki/wikis/personal/repo/<topic>/`, preserves Git history/remotes/drafts/uncommitted files, moves `meta/` into `~/.diffwiki/wikis/<slug>/meta/`, verifies file counts and SHA-256 digests before atomically writing `wikis.json` and recording SemVer `version` + `appliedMigrations` in `config.json`, and retains all legacy files on disk.

## Search & Plugins

> **See also:** [docs/plugins.md](plugins.md), [docs/search.md](search.md), [docs/architecture/search.md](architecture/search.md).

`query(term, opts)` supports wiki (`wikis: string[]`) and folder prefix (`prefix: string`) scoping across both the built-in zero-dependency BM25 engine (`bm25.ts`) and subprocess plugins (`diffwiki-qmd`, `diffwiki-ripgrep`). Article mutations emit `wiki-added`, `wiki-removed`, `article-created`, `article-updated`, and `article-removed` lifecycle events.

## apps/wiki — SvelteKit Web UI & Static Export

`apps/wiki` is a SvelteKit 2 + Svelte 5 SSR application (`@sveltejs/adapter-node`) that reads `~/.diffwiki/wikis.json` on the server in live mode, and switches via a compile-time `IS_STATIC` (`PUBLIC_DIFFWIKI_STATIC` / `VITE_DIFFWIKI_STATIC`) seam in `src/lib/data-source.ts` to pre-generated `_data/*.json` + `search-index.json` in static exports.

### Routes

| Route | Description |
|---|---|
| `/` | Wordmark, search bar, remembered wiki pills (with read-only lock badge), inline Git URL form (live only), or legacy migration banner |
| `/[host=githost]/[owner]/[repo]/[...subpath]` | Live-only direct Git URL loader: discovers, clones into `wikis/<slug>/repo`, registers, and redirects to `/<slug>` (422 on `WikiSourceNotFoundError`) |
| `/open?url=...` | Live-only query-param Git URL loader |
| `/search?q=&w=&prefix=` | Ranked search with wiki filter dropdown, folder prefix filter, and engine mode picker |
| `/[wiki]/[...slug]` | Rendered article (eval-free Shiki + progressive Mermaid + TOC + Knowledge Graph) or directory listing |
| `/api/wikis`, `/api/wikis/open`, `/api/wikis/[slug]/refresh` | JSON API for listing, opening, and refreshing wikis |

### Static Export (`apps/wiki/bin/export.mjs`)

`diffwiki site export` resolves its target selection via `resolveWikiSelection` (defaulting to the single default wiki unless `--all`, `-w <slugs>`, or `--project` is passed), emits `_data/{wikis,nav-tree,graph,site}.json`, `_data/doc/<wiki>/*.json`, and `search-index.json`, copies `dist-static` client assets, and prerenders routes through the adapter-node handler (`hooks.server.ts` serves `_data/*` from disk during prerender).

## Detailed Component Docs

- [Wikis & Git Discovery](architecture/wikis.md) — `WikiEntry`, `diffwiki.yaml` vs `docs/`, `repoId + subPath`, `canPush()`, and safe removal.
- [Static Site Generation](architecture/static-site-generation.md) — SvelteKit `IS_STATIC` seam, default-wiki export, base-path handling.
- [Search](architecture/search.md) — shared BM25 scorer, wiki + prefix filtering, `search-index.json`.
- [Knowledge Graph](architecture/graph/index.md) — `libs/diffwiki-graph` (`server` + `client`), `ForceGraph` UI, and subset-export parity.
- [Source Metadata & Provenance](architecture/source-metadata.md) — per-wiki `~/.diffwiki/wikis/<slug>/meta/` layout and capture contracts.
- [App Shell](architecture/app-shell.md) — three-column responsive layout and tokens.
- [Agent Skills](agent-skills.md) — `dw-*` skills and shared authoring agents.
