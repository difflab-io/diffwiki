# Knowledge Graph UI

## Overview

The Knowledge Graph UI displays an Obsidian-style interactive graph in two places for every wiki article: a compact local-neighbourhood preview in the right sidebar (`KnowledgeGraph`) and a full-screen whole-wiki dialog (`GraphOverlay`). Pure projection logic lives in `diffwiki-graph/client`, the presentational SVG force renderer lives in `@diffwiki/ui` (`ForceGraph`), and app-coupled routing, persistence, and data loading stay in `apps/wiki`.

## Design

### Layout

```text
Right Sidebar (desktop >= 1344px)          Full-Screen Overlay (Dialog)
+-------------------------------+          +------------------------------------------+
|                    [Expand]   |          |                 [Links|Tags] [Aim] [X]   |
|       o --- (*) --- o         |  click   |         o --- o      #tag                |
|            /                  | =======> |        /       \    /    \               |
|           o                   |          |     (*) ------- o --      o              |
+-------------------------------+          +------------------------------------------+
```

### Component Boundary

```mermaid
flowchart LR
  Data["apps/wiki data-source.ts\n/api/graph or _data/graph.json"] --> Overlay["GraphOverlay.svelte\n(apps/wiki)"]
  Doc["PageData.graph\n(LocalGraph)"] --> Sidebar["KnowledgeGraph.svelte\n(apps/wiki)"]
  Sidebar --> Client["diffwiki-graph/client\nderiveGraphView · toGraphMode"]
  Overlay --> Client
  Client --> Force["ForceGraph.svelte\n(@diffwiki/ui + lazy d3-force)"]
```

- `diffwiki-graph/client`: owns pure view projection (`deriveGraphView`) and mode normalization (`toGraphMode`), with zero Svelte, router, or Node imports.
- `@diffwiki/ui` (`ForceGraph.svelte`): owns presentational d3-force simulation, pan/zoom/drag, theme token reads, and SVG rendering, with zero domain or router imports.
- `apps/wiki` (`KnowledgeGraph.svelte`, `GraphOverlay.svelte`): own `$app/navigation` routing, `localStorage` mode persistence, `@cloudvoyant/helical-svelte` Dialog shell, and `loadGraph()` data loading.

### Behavior

- **Default:** The sidebar renders the page's precomputed `LocalGraph` centred on `graph.focus` in `'proximity'` mode (hyperlinks visible; shared tags act as invisible layout springs).
- **Interaction:** Clicking a page node navigates to that article. Clicking the preview or expand icon opens `GraphOverlay` with the whole-wiki graph. Users can toggle **Links** (`proximity`) vs **Tags** (`hubs`) without refetching, pan and pointer-zoom, drag nodes, and recenter on the active page.
- **Loading, empty, and error:** While `loadGraph()` resolves, the overlay shows `Loading graph…`. If a graph has zero nodes, the preview shows `No links on this page yet.` and the overlay shows `No links between pages yet.`. Fetch failures fall back to an empty graph cleanly.
- **Accessibility:** The SVG uses `role="img"` with `aria-label="Knowledge graph"`. Article nodes are focusable `role="button"` circles supporting `Enter` and `Space`; tag hubs are diamond `<rect>` elements. The overlay uses a semantic dialog with screen-reader title/description and a `radiogroup` mode switch.

## Implementation

### Public API

| Component / Export | Package | Key Props / Arguments |
| --- | --- | --- |
| `ForceGraph` | `@diffwiki/ui` | `nodes`, `edges`, `focus?`, `width`, `height`, `labels?`, `interactive?`, `recenterSignal?`, `onSelectNode?` |
| `KnowledgeGraph` | `apps/wiki` | `graph: LocalGraph` |
| `GraphOverlay` | `apps/wiki` | `open`, `onOpenChange`, `focus?`, `mode`, `onModeChange` |
| `deriveGraphView(graph, mode)` | `diffwiki-graph/client` | Projects `LinkGraph` into `{ nodes, edges: GraphViewEdge[] }` |

### State and Data Flow

- `KnowledgeGraph` owns `open` (dialog visibility) and `mode` (`GraphMode`), persisting `mode` to `localStorage` under `diffwiki:graph-mode`.
- `GraphOverlay` lazily fetches the whole-wiki `LinkGraph` on first open via `loadGraph()`, which compiles to `/api/graph` in live mode and `/_data/graph.json` in static exports.
- Both components derive `GraphView` reactively via `deriveGraphView()`, so mode switches are pure in-memory projections with zero network traffic.

### Styling and Responsiveness

- `ForceGraph` reads CSS theme tokens (`--foreground`, `--muted-foreground`, `--primary`) from `document.documentElement` and watches class mutations so dark/light theme switches update colours live.
- `d3-force` is dynamically imported inside `$effect`, keeping it out of SSR and initial bundles and avoiding `eval` for strict CSP compatibility.
- Labels render in a non-scaled SVG overlay layer so text remains crisp while zooming; all labels appear automatically when zoomed past `1.4x`.

### Maintainer Notes

- **Precomputed static latency:** In static exports, `_data/graph.json` and per-doc `LocalGraph` payloads are precomputed at build time. E2E checks in `e2e/wiki/static-export.spec.ts` enforce tight hydration and overlay render bounds (`<= 2000ms`) with zero `/api/*` network requests to guard against runtime regressions.
- **UI boundary rule:** Do not move `KnowledgeGraph.svelte` or `GraphOverlay.svelte` into `@diffwiki/ui` or `libs/diffwiki-graph` while they depend on `$app/navigation`, `$lib/data-source`, and `$lib/paths`. Keep pure graph algorithms in `diffwiki-graph/client` and generic rendering primitives in `@diffwiki/ui`.
