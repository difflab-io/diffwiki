# `diffwiki-graph` — server architecture

## Overview

`diffwiki-graph` (`libs/diffwiki-graph`) owns knowledge-graph construction, publishable static-export filtering, local-neighbourhood slicing, and client view projection for diffwiki. It separates Node.js graph building (`diffwiki-graph/server`) from pure browser-safe slicing and projection (`diffwiki-graph/client`), keeping `diffwiki-core` free of graph construction and avoiding circular dependencies.

## Requirement

### Functional

- FR1: Build a whole-wiki `LinkGraph` with one node per article (including folder and wiki index pages), one directed edge per resolved internal link, and one hub node per distinct tag.
- FR2: Build a precomputed, publishable `LinkGraph` for static exports that filters by included wikis and excludes `system`, `private`, and `draft` wikis, articles, private folder subtrees, dangling edges, and orphan tag hubs.
- FR3: Slice a per-page `LocalGraph` neighbourhood (focus, direct link neighbours, tag hubs, and capped 2-hop co-tagged siblings) with subset-export parity.
- FR4: Support explicit cache invalidation when wikis are added or refreshed in a live server.

### Non-Functional

- NFR1: Zero circular dependencies: `diffwiki-graph/server` depends on `diffwiki-core`, while `diffwiki-core` never imports `diffwiki-graph`.
- NFR2: `diffwiki-graph/client` contains zero `node:*` or `diffwiki-core` runtime imports so browser bundles stay small and CSP-safe.
- NFR3: Publishable npm package (ESM + CJS + `.d.ts` via `tsup`) with explicit `.`, `./server`, and `./client` export subpaths.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  WikiSrv["apps/wiki (server + export)"] --> GraphSrv["diffwiki-graph/server"]
  WikiUI["apps/wiki (Svelte UI)"] --> GraphCli["diffwiki-graph/client"]
  GraphSrv --> Core["diffwiki-core"]
  GraphSrv --> Local["client/local.ts (localGraph)"]
  GraphCli --> Local
  GraphCli --> View["client/view.ts (deriveGraphView)"]
  WikiSrv --> Site["diffwiki-core resolvePage({ localGraph })"]
```

- `src/server/graph.ts`: walks registered wikis via `diffwiki-core` (`listWikis`, `listArticleTree`, `readArticle`, `wikiMeta`, `extractArticleLinks`), applies visibility rules, deduplicates edges, emits tag hubs, and memoises the live graph per process.
- `src/server/index.ts`: Node.js entry point exporting `buildLinkGraph`, `buildPublishableGraph`, `invalidateLinkGraph`, `localGraph`, and graph types.
- `src/client/local.ts`: pure `localGraph()` slicer shared by server page assembly, static export, and browser code.
- `src/client/view.ts`: pure `deriveGraphView()` projection (`proximity` vs `hubs`) and `toGraphMode()` normalizer.
- `src/client/types.ts`: pure TypeScript contracts (`GraphNode`, `GraphEdge`, `LinkGraph`, `LocalGraph`).

### Data and Control Flow

```mermaid
sequenceDiagram
  participant Caller as Live API / Static Export
  participant Graph as diffwiki-graph/server
  participant Core as diffwiki-core
  Caller->>Graph: buildLinkGraph() or buildPublishableGraph(opts)
  Graph->>Core: listWikis(), listArticleTree(), readArticle()
  Graph->>Core: extractArticleLinks(body, ctx)
  Graph-->>Caller: LinkGraph { nodes, edges }
  Caller->>Graph: localGraph(fullGraph, focusId, include?)
  Caller->>Core: resolvePage(wiki, slug, { localGraph })
  Core-->>Caller: PageData { ..., graph }
```

In live mode, `apps/wiki/src/lib/server/graph.ts` serves `buildLinkGraph()` through `/api/graph`, and `apps/wiki/src/lib/server/doc.ts` attaches `localGraph(fullGraph, focusId)` after `resolvePage()`. Adding or refreshing a wiki in `apps/wiki/src/lib/server/wikis.ts` calls `invalidateLinkGraph()`.

In static export mode, `apps/wiki/bin/export.mjs` calls `buildPublishableGraph({ include, staticMode: true })` once, writes `<out>/_data/graph.json`, and passes `localGraph(publishableGraph, focusId, include)` into every `resolvePage()` call so sidebar previews never reference excluded or private pages.

### Interfaces and Contracts

| Export | Entrypoint | Role |
| --- | --- | --- |
| `buildLinkGraph()` | `diffwiki-graph/server` | Build and memoise the live whole-wiki `LinkGraph` (includes system content). |
| `buildPublishableGraph(opts?)` | `diffwiki-graph/server` | Precompute a leak-free `LinkGraph` filtered by `include`, `staticMode`, and `showSystem`. |
| `invalidateLinkGraph()` | `diffwiki-graph/server` | Clear the in-process memoised live graph after wiki mutations or in tests. |
| `localGraph(graph, focusId, include?, siblingCap?)` | `diffwiki-graph/client`, `diffwiki-graph/server` | Slice a focused neighbourhood with optional wiki-slug pruning and sibling cap (default `12`). |
| `deriveGraphView(graph, mode)` | `diffwiki-graph/client` | Project `LinkGraph` to `GraphView` for `'proximity'` (force-only tags) or `'hubs'` (visible tag nodes). |
| `toGraphMode(value)` / `DEFAULT_GRAPH_MODE` | `diffwiki-graph/client` | Normalize persisted view mode values safely to `'proximity' \| 'hubs'`. |

Core payload types:

| Type | Fields | Notes |
| --- | --- | --- |
| `GraphNode` | `id`, `kind: 'article' \| 'tag'`, `wiki`, `slug`, `title` | Article id is `<wiki>/<slug>`; tag hub id is `tag:<name>` with title `#<name>`. |
| `GraphEdge` | `source`, `target`, `kind: 'link' \| 'tag'` | Self, dead, external, and duplicate edges are dropped during assembly. |
| `LinkGraph` | `nodes: GraphNode[]`, `edges: GraphEdge[]` | Whole-wiki or filtered publishable graph. |
| `LocalGraph` | `focus: string`, `nodes: GraphNode[]`, `edges: GraphEdge[]` | Embedded in `DocData.graph` for sidebar previews. |
| `PublishableGraphOptions` | `include?`, `staticMode?`, `showSystem?` | Controls static leak filtering and wiki subsetting. |

## Implementation

### Package Layout and Build

Built with `tsup` across three entrypoints (`src/index.ts`, `src/server/index.ts`, `src/client/index.ts`) producing ESM, CJS, and `.d.ts` outputs. Link extraction is delegated to `diffwiki-core`'s `extractArticleLinks` so markdown link resolution never drifts between article rendering and graph edges.

### Known Limits

Live-server process memoisation clears on `openRemoteWiki` and `refreshSingleWiki`, but local filesystem edits outside those routes still require a server restart until file-watcher invalidation is wired to `invalidateLinkGraph()`.

## References

- Source: [libs/diffwiki-graph/src/](../../../libs/diffwiki-graph/src/)
- Client and UI architecture: [docs/architecture/graph/ui.md](ui.md)
- Static export pipeline: [docs/architecture/static-site-generation.md](../static-site-generation.md)
- Link extraction: [libs/diffwiki-core/src/render.ts](../../../libs/diffwiki-core/src/render.ts)
