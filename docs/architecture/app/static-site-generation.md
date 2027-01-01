# Static Site Generation

<!-- Component type: library -->
<!-- Path: apps/wiki (export harness + data-source seam) + libs/diffwiki-core/src/site.ts -->

## Overview

Static site generation exports one or more wikis (the default wiki by default) as a self-contained bundle — pre-rendered SvelteKit pages, hashed assets, JSON data, and a client-side BM25 search index — that runs on any static file host such as GitHub Pages with no process at runtime.

## Requirements

- Must produce a bundle that renders every collection, article, and folder listing with no server at runtime — a plain file host serves it verbatim.
- Must reuse the live application's React interface (sidebar, table of contents, theme, article rendering) rather than a second interface, so the static output does not drift from the live one.
- Must keep the live server-side-rendered (SSR) application unchanged: the static behaviour is selected only at build time.
- Must degrade search to an offline client-side match (no server), and must omit live git branch information, emitting a console warning for each affected collection.
- Must support deployment under a configurable base path (a GitHub Pages project sub-path), prefixing every asset and route URL.

## Design

### Build-time data seam

The live application loads all data through `createServerFn` handlers that run on Node. A static host has no Node process, so a single module — `apps/wiki/src/lib/data-source.ts` — selects the data implementation at build time from the `VITE_DIFFWIKI_STATIC` environment variable. Live builds delegate to the server functions unchanged; static builds fetch pre-generated JSON. Because the switch is a compile-time constant, the unused branch is tree-shaken, so the static client bundle contains no server-function code.

### One set of builders

The canonical page and navigation logic lives once in `packages/diffwiki-core/src/site.ts`. Both the live server functions and the export harness call the same builders, so a single implementation feeds live browsing, static prerendering, and static client navigation — there is no duplicated rendering path to drift.

### Prerender through the built server bundle

Rather than adopt a framework prerender crawler, the harness drives the built server bundle's own `fetch` handler for each route and captures the streamed markup. A fetch shim resolves `_data/` requests from the local file system during prerender, so no HTTP server is needed. This reuses the exact same code path the production server uses, which keeps the prerendered markup hydratable by the shipped client bundle.

```mermaid
graph LR
  core["core/site.ts builders"] --> sfn["live server functions"]
  core --> harness["export harness (bin/export.mjs)"]
  harness --> data["_data/*.json + search-index.json"]
  harness --> html["prerendered *.html"]
  harness --> assets["copied dist-static client assets"]
  data --> out["static bundle <out>"]
  html --> out
  assets --> out
```

## Implementation

### Public API Surface

The static path is assembled from three seams:

| Seam | Location | Role |
|------|----------|------|
| `loadNavTree` / `loadCollections` / `loadPage` | `apps/wiki/src/lib/data-source.ts` | Build-time-switched loaders the route loaders call; live → server functions, static → `${BASE_URL}_data/` JSON. |
| `buildNavTree` / `buildCollections` / `resolvePage` / `toTreeNodes` | `packages/diffwiki-core/src/site.ts` | Shared builders producing `CollectionTree[]`, `CollectionInfo[]`, and `PageData`. The thin app server functions (`server/collections.ts`, `server/doc.ts`) only wrap these. |
| Export harness | `apps/wiki/bin/export.mjs` | Node script that assembles the bundle (steps below). |

### Export flow

1. Emit `_data/` — call `buildNavTree`, `buildWikis`, and `buildSiteConfig` and write each result as JSON under `<out>/_data/`.
2. Precompute publishable search index & knowledge graph — call `buildPublishableSearchIndex({ include, staticMode: true })` (`diffwiki-search`) to emit `<out>/search-index.json` and `buildPublishableGraph({ include, staticMode: true })` (`diffwiki-graph/server`) to emit `<out>/_data/graph.json`. Both exclude `system`, `private`, and `draft` wikis/articles (including public children of private folders), prune dangling edges, and omit orphan tag hubs.
3. Emit per-doc JSON — call `resolvePage(wiki, slug, { localGraph: localGraph(publishableGraph, focusId, include) })` reusing the precomputed publishable graph for every page's sidebar preview.
4. Copy client assets — copy the `dist-static/` Vite output (bundles, styles, hashed assets, `public/`) into `<out>`.
5. Prerender pages — for each route, fetch from the built SvelteKit adapter-node `handler` on an ephemeral loopback port and write the returned markup to `<out>/<route>/index.html`.
6. Emit `.nojekyll` — so GitHub Pages serves `_data/` paths and hashed filenames verbatim.

The harness is reached through `apps/wiki/bin/wiki-server.mjs` when its first argument is `export`, mirroring how the app is spawned to serve; the command-line interface's `diffwiki site export` spawns it the same way `diffwiki ui up` spawns the live server. Production builds (`mise run build`) also produce `apps/wiki/dist-static/`, shipped in the published package so `diffwiki site export` works from an installed copy without a development environment.

### Selecting wikis

`diffwiki site export` exports only the **default wiki** by default (`--project [dir]` → `-w/--wiki <slugs>` → `--all` → cwd wiki → `config.defaultWiki`), aborting cleanly with `NoDefaultWikiError` if none is resolved. `--filter <globs>` and `--exclude <globs>` narrow the selected set via `resolveWikiSelection` (`libs/diffwiki-core/src/select.ts`). The chosen set filters `_data/nav-tree.json`, `_data/wikis.json`, `_data/graph.json`, `search-index.json`, and emitted `_data/doc/<wiki>/*` pages. Live-only Git URL routes (`/open`, `/[host=githost]/[owner]/[repo]`, `/api/wikis/open`, and the homepage Git URL form) are disabled when `IS_STATIC` is enabled.

### Environment Variables / Configuration

| Variable | Description | Required |
|----------|-------------|----------|
| `VITE_DIFFWIKI_STATIC` | Set to `1` at build time to select the static data-source branch and disable live-reload. | no (default: live) |
| `DIFFWIKI_STATIC` | Set to `1` at export time to make core omit git branch status (with a per-collection console warning). | no |
| `DIFFWIKI_BASE` | Base URL path baked into the bundle (`vite base`); the router reads it as `import.meta.env.BASE_URL`. Pass a project sub-path such as `/my-repo/`. | no (default: `/`) |

## Deviations from the live app

A static build renders the same React shell and layout as the live app (see [`app-shell.md`](app-shell.md)), but a few behaviours change because there is no server at runtime. All are gated by the build-time `VITE_DIFFWIKI_STATIC` / export-time `DIFFWIKI_STATIC` flags, so the live app is unaffected.

| Area | Live app | Static export |
|------|----------|---------------|
| Data loading | Route loaders call `createServerFn` RPCs | Loaders fetch pre-generated JSON under `${BASE_URL}_data/` (the `data-source` seam) |
| Search | `/search` runs `native` BM25, `ripgrep` (bundled `@vscode/ripgrep` + in-process `fzf`), or optional `qmd` on the server via `/api/search` | Same `/search` page runs browser-safe `diffwiki-search/bm25` (`rankDocs`) client-side over precomputed `search-index.json`; `ripgrep` and `qmd` are server/CLI-only and excluded from exported bundles (no mode dropdown) |
| Sidebar git badges | External collections show branch + "behind remote" | Omitted (git state is unavailable); the exporter logs a `console.warn` per affected collection |
| Live reload | `/api/watch` SSE + chokidar re-render on file change | Compiled out — no server, content is frozen at export time |
| Base path | Served at `/` | Prefixed with `--base` (`DIFFWIKI_BASE`); assets and `_data` URLs are rewritten |

The layout itself (three responsive layouts, gutters, TOC placement) is identical to the live app — the shell is prerendered as-is and hydrates.

## References

- `apps/wiki/bin/export.mjs` — the export harness (emit data, copy assets, prerender).
- `apps/wiki/src/lib/data-source.ts` — build-time data seam.
- `packages/diffwiki-core/src/site.ts` — shared navigation and page builders.
- `mise-tasks/export` — one-step task: static Vite build then harness run.
- [`docs/architecture/diffwiki-search.md`](../diffwiki-search.md) — the static search index consumed by the exported site.
- [`docs/architecture/diffwiki-core/wikis-and-storage.md`](../diffwiki-core/wikis-and-storage.md) — the wiki model the exporter enumerates.
- [`docs/architecture/app/README.md`](README.md) — the `apps/wiki` SvelteKit and Hono API architecture.
- [SvelteKit](https://svelte.dev/docs/kit) — the SSR framework whose adapter-node handler the harness prerenders through.
