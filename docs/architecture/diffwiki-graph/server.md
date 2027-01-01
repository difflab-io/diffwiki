# `diffwiki-graph` — server architecture

## Overview

`diffwiki-graph` (`libs/diffwiki-graph`) owns knowledge-graph construction, publishable static-export filtering, deterministic precomputed layout computation, local-neighbourhood slicing, and client view projection for diffwiki. It separates Node.js graph building and synchronous layout precomputation (`diffwiki-graph/server`) from pure browser-safe slicing, O(E) bipartite projection, and client layout caching (`diffwiki-graph/client`), keeping `diffwiki-core` free of graph construction and avoiding circular dependencies.

## Requirement

### Functional

- Build a whole-wiki `LinkGraph` with one node per article (including folder and wiki index pages), one directed edge per resolved internal link, and one hub node per distinct tag.
- Build a precomputed, publishable `LinkGraph` for static exports that filters by included wikis and excludes `system`, `private`, and `draft` wikis, articles, private folder subtrees, dangling edges, and orphan tag hubs.
- Precompute deterministic settled `(x, y)` coordinates for both `proximity` and `hubs` modes using O(E) bipartite tag anchors, cache layouts in memory keyed by content `revision`, and serialize `revision` and `layouts` into `/api/graph` and static `_data/graph.json`.
- Slice a per-page `LocalGraph` neighbourhood (focus, direct link neighbours, tag hubs, and capped 2-hop co-tagged siblings) with subset-export parity.
- Support explicit cache invalidation (`invalidateLinkGraph`, `clearServerLayoutCache`, `clearGraphLayoutCache`) when wikis are added or refreshed in a live server.

### Non-Functional

- Zero circular dependencies: `diffwiki-graph/server` depends on `diffwiki-core` and `d3-force`, while `diffwiki-core` never imports `diffwiki-graph`.
- `diffwiki-graph/client` contains zero `node:*`, `d3-force`, or `diffwiki-core` runtime imports so browser bundles stay small and CSP-safe.
- Proximity-mode tag attraction scales strictly as O(E) bipartite anchor edges with bounded weights (`1 / sqrt(k)`), eliminating O(k²) pairwise tag cliques.
- Publishable npm package (ESM + CJS + `.d.ts` via `tsup`) with explicit `.`, `./server`, and `./client` export subpaths.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  WikiSrv["apps/wiki (server + export)"] --> GraphSrv["diffwiki-graph/server"]
  WikiUI["apps/wiki (Svelte UI)"] --> GraphCli["diffwiki-graph/client"]
  GraphSrv --> Core["diffwiki-core"]
  GraphSrv --> Layout["server/layout.ts (d3-force settle + revision cache)"]
  GraphSrv --> Local["client/local.ts (localGraph)"]
  GraphCli --> Local
  GraphCli --> View["client/view.ts (O(E) deriveGraphView)"]
  GraphCli --> Cache["client/cache.ts (computeGraphRevision + LRU)"]
  WikiSrv --> Site["diffwiki-core resolvePage({ localGraph })"]
```

- `src/server/graph.ts`: walks registered wikis via `diffwiki-core` (`listWikis`, `listArticleTree`, `readArticle`, `wikiMeta`, `extractArticleLinks`), applies visibility rules, deduplicates edges, emits tag hubs, attaches `revision` and precomputed `layouts`, and memoises the live graph per process.
- `src/server/layout.ts`: runs deterministic synchronous `d3-force` ticks (`simulation.stop(); simulation.tick(...)`) on canonically sorted nodes/edges with O(E) virtual tag anchors in `proximity` mode, rounds settled coordinates to 1 decimal place, and caches `GraphLayouts` in a bounded per-revision `Map`.
- `src/server/index.ts`: Node.js entry point exporting `buildLinkGraph`, `buildPublishableGraph`, `invalidateLinkGraph`, `computeGraphLayout`, `computeGraphLayouts`, `clearServerLayoutCache`, `computeGraphRevision`, `localGraph`, and graph types.
- `src/client/local.ts`: pure `localGraph()` slicer shared by server page assembly, static export, and browser code.
- `src/client/view.ts`: pure `deriveGraphView()` projection (`proximity` with O(E) bipartite `anchors` vs `hubs`), layout hydration from `graph.layouts` or client cache, and `toGraphMode()` normalizer.
- `src/client/cache.ts`: deterministic isomorphic `computeGraphRevision()` and bounded in-memory client layout LRU cache keyed by `(revision, mode)`.
- `src/client/types.ts`: pure TypeScript contracts (`GraphNode`, `GraphEdge`, `GraphPoint`, `GraphLayouts`, `LinkGraph`, `LocalGraph`).

### Data and Control Flow

```mermaid
sequenceDiagram
  participant Caller as Live API / Static Export
  participant Graph as diffwiki-graph/server
  participant Layout as server/layout.ts
  participant Core as diffwiki-core
  Caller->>Graph: buildLinkGraph() or buildPublishableGraph(opts)
  Graph->>Core: listWikis(), listArticleTree(), readArticle()
  Graph->>Core: extractArticleLinks(body, ctx)
  Graph->>Layout: computeGraphLayouts({ nodes, edges, revision })
  Layout-->>Graph: GraphLayouts { proximity, hubs } (cached by revision)
  Graph-->>Caller: LinkGraph { nodes, edges, revision, layouts }
  Caller->>Graph: localGraph(fullGraph, focusId, include?)
  Caller->>Core: resolvePage(wiki, slug, { localGraph })
  Core-->>Caller: PageData { ..., graph }
```

In live mode, `apps/wiki/src/lib/server/graph.ts` serves `buildLinkGraph()` (including `revision` and `layouts`) through `/api/graph`, and `apps/wiki/src/lib/server/doc.ts` attaches `localGraph(fullGraph, focusId)` after `resolvePage()`. Adding or refreshing a wiki in `apps/wiki/src/lib/server/wikis.ts` calls `invalidateLinkGraph()`, clearing both the memoised graph and the server layout cache.

In static export mode, `apps/wiki/bin/export.mjs` calls `buildPublishableGraph({ include, staticMode: true })` once, writes `<out>/_data/graph.json` with precomputed `revision` and `layouts`, and passes `localGraph(publishableGraph, focusId, include)` into every `resolvePage()` call so sidebar previews never reference excluded or private pages.

### Interfaces and Contracts

```ts
import { buildPublishableGraph, localGraph } from 'diffwiki-graph/server';
import { deriveGraphView } from 'diffwiki-graph/client';

const full = await buildPublishableGraph({ include: new Set(['eng']), staticMode: true });
const local = localGraph(full, 'eng/recipes/setup', new Set(['eng']));
const view = deriveGraphView(local, 'proximity'); // { nodes, anchors, edges, settled }
```

#### `diffwiki-graph/server` (Node)

```ts
function buildLinkGraph(): Promise<LinkGraph>;
function buildPublishableGraph(opts?: PublishableGraphOptions): Promise<LinkGraph>;
function invalidateLinkGraph(): void;
function computeGraphLayout(graph: LinkGraph, mode: GraphMode): Record<string, GraphPoint>;
function computeGraphLayouts(graph: LinkGraph): GraphLayouts;
function clearServerLayoutCache(): void;
function computeGraphRevision(graph: Pick<LinkGraph, 'nodes' | 'edges'>): string;
function localGraph(graph: LinkGraph, focusId: string, include?: ReadonlySet<string>, siblingCap?: number): LocalGraph;
```

#### `diffwiki-graph/client` (Browser + Node)

```ts
function deriveGraphView(graph: LinkGraph, mode: GraphMode): GraphView;
function toGraphMode(value: unknown): GraphMode;
const DEFAULT_GRAPH_MODE: GraphMode;
function computeGraphRevision(graph: Pick<LinkGraph, 'nodes' | 'edges'>): string;
function getCachedGraphLayout(revision: string, mode: GraphMode): Record<string, GraphPoint> | undefined;
function setCachedGraphLayout(revision: string, mode: GraphMode, points: Record<string, GraphPoint>): void;
function seedGraphLayoutCache(revision: string, layouts: GraphLayouts): void;
function clearGraphLayoutCache(): void;
function localGraph(graph: LinkGraph, focusId: string, include?: ReadonlySet<string>, siblingCap?: number): LocalGraph;
```

#### Core Payload Types

```ts
interface GraphPoint { x: number; y: number }
interface GraphLayouts { proximity: Record<string, GraphPoint>; hubs: Record<string, GraphPoint> }
interface GraphNode { id: string; kind: 'article' | 'tag'; wiki: string; slug: string; title: string }
interface GraphEdge { source: string; target: string; kind: 'link' | 'tag' }
interface LinkGraph { nodes: GraphNode[]; edges: GraphEdge[]; revision?: string; layouts?: GraphLayouts }
interface LocalGraph extends LinkGraph { focus: string }
interface GraphView { nodes: GraphViewNode[]; anchors: GraphAnchor[]; edges: GraphViewEdge[]; settled: boolean }
interface PublishableGraphOptions { include?: ReadonlySet<string>; staticMode?: boolean; showSystem?: boolean }
```

## Implementation

### Package Layout and Build

Built with `tsup` across three entrypoints (`src/index.ts`, `src/server/index.ts`, `src/client/index.ts`) producing ESM, CJS, and `.d.ts` outputs. Link extraction is delegated to `diffwiki-core`'s `extractArticleLinks` so markdown link resolution never drifts between article rendering and graph edges.

### Known Limits

Live-server process memoisation clears on `openRemoteWiki` and `refreshSingleWiki`, while client caches clear on SSE `/api/watch` events; local filesystem edits outside wiki routes still require calling `invalidateLinkGraph()` if server-side file-watcher invalidation is desired.

## References

- Source: [libs/diffwiki-graph/src/](../../../libs/diffwiki-graph/src/)
- Client and UI architecture: [docs/architecture/diffwiki-graph/ui.md](ui.md)
- Static export pipeline: [docs/architecture/app/static-site-generation.md](../app/static-site-generation.md)
- Link extraction: [libs/diffwiki-core/src/render.ts](../../../libs/diffwiki-core/src/render.ts)
