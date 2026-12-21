# Knowledge Graph UI

## Overview

The Knowledge Graph UI displays an Obsidian-style interactive graph in two places for every wiki article: a compact local-neighbourhood preview in the right sidebar (`KnowledgeGraph`) and a full-screen dialog (`GraphOverlay`) that opens in **Local** scope by default with a **Local / Global** scope toggle. Pure projection and client layout caching live in `diffwiki-graph/client`, the presentational SVG force renderer lives in `@diffwiki/ui` (`ForceGraph`), and app-coupled routing, persistence, and data loading stay in `apps/wiki`.

## Design

### Layout

```text
Right Sidebar (desktop >= 1344px)          Full-Screen Overlay (Dialog)
+-------------------------------+          +--------------------------------------------------+
|                    [Expand]   |          | < >        [Local|Global] [Links|Tags] [Aim] [X]   |
|       o --- (*) --- o         |  click   |                                                  |
|            /                  | =======> |           o --- (*) --- o      #tag              |
|           o                   |          |                /                                 |
+-------------------------------+          +--------------------------------------------------+
```

### Component Boundary

```mermaid
flowchart LR
  Data["apps/wiki data-source.ts\ncached /api/graph or _data/graph.json"] -->|"on Global toggle"| Overlay["GraphOverlay.svelte\n(apps/wiki)"]
  Doc["PageData.graph\n(LocalGraph)"] --> Sidebar["KnowledgeGraph.svelte\n(apps/wiki)"]
  Doc -->|"default Local scope"| Overlay
  Sidebar --> Client["diffwiki-graph/client\nderiveGraphView · layout cache"]
  Overlay --> Client
  Client --> Force["ForceGraph.svelte\n(@diffwiki/ui, frame-0 precomputed render)"]
```

- `diffwiki-graph/client`: owns pure O(E) bipartite view projection (`deriveGraphView`), mode normalization (`toGraphMode`), `computeGraphRevision`, and the client `(revision, mode)` layout LRU cache, with zero Svelte, router, `d3-force`, or Node imports.
- `@diffwiki/ui` (`ForceGraph.svelte`): owns presentational SVG rendering, viewport-independent `autoFit` transform, frame-0 rendering of precomputed `(x, y)` coordinates, synchronous fallback settling for uncached small graphs, pan/zoom/drag, and theme token reads, with zero domain or router imports.
- `apps/wiki` (`KnowledgeGraph.svelte`, `GraphOverlay.svelte`): own `$app/navigation` routing, `localStorage` mode persistence, `@cloudvoyant/helical-svelte` Dialog shell (with inline top-right `DialogDismiss` override `static top-auto right-auto`), Local/Global scope state, and cached `loadGraph()` loading.

### Behavior

- **Default:** Both the sidebar preview and the fullscreen overlay open in **Local** scope centred on `graph.focus` in `'proximity'` mode (hyperlinks visible; shared tags act as invisible O(E) bipartite anchors). Opening fullscreen makes zero `/api/graph` or `_data/graph.json` requests until the user selects **Global**.
- **Scope and mode switching:** Users toggle **Local** vs **Global** (`aria-label="Graph scope"`) and **Links** (`proximity`) vs **Tags** (`hubs`, `aria-label="Graph mode"`). Global view reads precomputed `layouts` from `/api/graph` or `_data/graph.json` and renders settled immediately (`data-graph-settled="true"`) with zero startup animation.
- **Resize and interaction:** Viewport resizes (`ResizeObserver`) only recompute the pure `autoFit` SVG transform and never restart a force simulation. Clicking or hovering any node displays a floating popover above it (replacing below-node SVG text labels) with a node-type header (`Page` / `Current page` / `Topic`), a single borderless `Open in new tab` icon button on the far right, and a full wrapped title (clickable to visit for non-current pages). Hovering another node shows an independent hover popover without dismissing the pinned clicked node's popover. Clicking an article node reorients the viewport centered on that node (preserving zoom) and records it in top-left borderless Back/Forward node history (`Previous graph node` / `Next graph node`) instead of redirecting immediately; users can also pan, wheel-zoom, drag nodes, dismiss the pinned popover on background click, and recenter on the active page.
- **Loading, empty, and error:** While `loadGraph()` resolves on first Global switch, the overlay shows `Loading graph…`. Empty graphs show `No links on this page yet.` (Local) or `No links between pages yet.` (Global). Fetch failures fall back to an empty graph cleanly.
- **Accessibility:** The SVG uses `role="img"` with `aria-label="Knowledge graph"` and `data-graph-settled`. Article nodes are focusable `role="button"` circles supporting `Enter` and `Space` with a circular SVG focus/selection ring (`outline: none` suppresses the browser's rectangular outline box); tag hubs are diamond `<rect>` elements; hidden proximity anchors are excluded from rendered shapes and fit bounds. The overlay uses a semantic dialog with node-history controls, `radiogroup` controls for scope and mode, and an aligned top-right `Close graph` button.

## Implementation

### Interfaces and Contracts

| Component / Export | Package | Signature / Key Props | Runtime |
| --- | --- | --- | --- |
| `ForceGraph` | `@diffwiki/ui` | `nodes: ForceGraphNode[]` (`x?`, `y?`, `hidden?`), `edges`, `focus?`, `selected?`, `hovered?`, `reorientTarget?`, `width`, `height`, `labels?`, `interactive?`, `recenterSignal?`, `onSelectNode?`, `onHoverNode?`, `onBackgroundClick?`, `onSelectedPositionChange?`, `onHoveredPositionChange?`, `onLayoutSettled?` | Browser (Svelte 5) |
| `KnowledgeGraph` | `apps/wiki` | `graph: LocalGraph` | Browser / SSR (Svelte 5) |
| `GraphOverlay` | `apps/wiki` | `open`, `onOpenChange`, `localGraph: LocalGraph`, `focus?`, `mode`, `onModeChange` | Browser / SSR (Svelte 5) |
| `loadGraph` / `invalidateGraphCache` | `apps/wiki` | Cached `/api/graph` or `_data/graph.json` loader; invalidated on live-reload `/api/watch` events | Browser / SSR |
| `deriveGraphView` | `diffwiki-graph/client` | `(graph: LinkGraph, mode: GraphMode) => GraphView` (`nodes`, `anchors`, `edges`, `settled`) | Browser / Node |

### State and Data Flow

- `KnowledgeGraph` owns `open` (dialog visibility) and `mode` (`GraphMode`), persisting `mode` to `localStorage` under `diffwiki:graph-mode`, and forwards `localGraph={graph}` to `GraphOverlay`.
- `GraphOverlay` resets `scope` to `'local'` on open and lazily calls cached `loadGraph()` only when switched to `'global'`.
- Both components hydrate node positions from `graph.layouts` or the client `(revision, mode)` cache via `deriveGraphView()`, and persist newly settled local layouts via `onLayoutSettled`.

### Styling and Responsiveness

- `ForceGraph` reads CSS theme tokens (`--foreground`, `--muted-foreground`, `--primary`) from `document.documentElement` and watches class mutations so dark/light theme switches update colours live.
- `d3-force` is dynamically imported only when coordinates are missing or when a user drags a small interactive graph, keeping precomputed Global views free of startup physics work and strict-CSP safe.
- Node labels are rendered exclusively via the HTML popover in `GraphOverlay` (on hover and click) with zero below-node SVG `<text>` elements.
- `DialogDismiss` passes `static top-auto right-auto` to override `@cloudvoyant/helical-ui`'s `absolute right-4 top-4` base class so the close icon aligns inline at the right edge of the `top-3 right-3` dialog toolbar.

### Maintainer Notes

- **Precomputed static latency:** In static exports, `_data/graph.json` ships with precomputed `revision` and `layouts` (`proximity` + `hubs`). E2E checks in `e2e/wiki/static-export.spec.ts` enforce tight Local/Global overlay bounds (`<= 2000ms`), `data-graph-settled="true"`, and zero `/api/*` network requests, while `e2e/wiki/graph.spec.ts` verifies top-right close-button alignment, Local-by-default scope, and zero frame-to-frame/resize coordinate drift.
- **UI boundary rule:** Do not move `KnowledgeGraph.svelte` or `GraphOverlay.svelte` into `@diffwiki/ui` or `libs/diffwiki-graph` while they depend on `$app/navigation`, `$lib/data-source`, and `$lib/paths`. Keep pure graph algorithms in `diffwiki-graph/client` and generic rendering primitives in `@diffwiki/ui`.
