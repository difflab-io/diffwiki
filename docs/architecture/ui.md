# `ui` (`libs/ui` / `@diffwiki/ui`): software architecture

## Overview

`@diffwiki/ui` (`libs/ui`, private workspace package) provides reusable, presentational Svelte 5 UI primitives shared across Diffwiki web surfaces (`apps/wiki` and future hosted integrations). Every component in `@diffwiki/ui` is strictly free of domain types (`diffwiki-core`), router imports (`$app/*`), and transport/fetch logic; host applications supply data, link snippets, and callbacks while reusing `@cloudvoyant/helical-ui` and `@cloudvoyant/helical-svelte` primitives first.

## Requirement

### Functional

- Provide domain-agnostic Svelte 5 primitives for Diffwiki navigation, visualization, and editing: `DiffwikiMark`, `Breadcrumbs`, `NavTree`, `TableOfContents`, `CyclingText`, `ForceGraph`, and `HtmdEditor` (with synchronous `parseHtmd`/`serializeHtmd` Markdown round-tripping).
- Accept custom Svelte 5 `Snippet` slots (`link`, `badge`, `trailing`) on navigational primitives (`Breadcrumbs`, `NavTree`) so host apps inject their own router anchors, base-path prefixing, and domain badges without coupling `@diffwiki/ui` to SvelteKit.
- Support controlled tree expansion (`expandedIds`, `onToggleExpand`) in `NavTree` so host apps persist expanded state across route changes.
- Render interactive pan/zoom/selection SVG knowledge graphs in `ForceGraph` with optional precomputed `(x, y)` coordinates, hidden virtual tag anchors (`hidden: true`), programmatic viewport reorientation (`reorientTarget`), and settled position reporting (`onLayoutSettled`).

### Non-Functional

- Isolation: zero imports from `diffwiki-core`, `diffwiki-graph/server`, SvelteKit (`$app/*`), or Node built-ins; safe for SSR and static browser bundles.
- Design consistency: compose `@cloudvoyant/helical-svelte` primitives (`SidebarMenu`, `SidebarMenuItem`, etc.) and `@cloudvoyant/helical-ui` `cn()` / theme CSS variables (`--primary`, `--background`, `--muted-foreground`, etc.) rather than hardcoding colors.
- Accessibility: expose semantic landmarks, `aria-label`, `aria-expanded`, and keyboard-operable controls across navigation and graph primitives.

## Design

### Components and Responsibilities

```mermaid
flowchart TD
  App["apps/wiki (SvelteKit routes & wrappers)"] --> UI["libs/ui (@diffwiki/ui)"]
  UI --> Mark["DiffwikiMark<br/>brand SVG mark"]
  UI --> Crumbs["Breadcrumbs<br/>snippet-customizable breadcrumb trail"]
  UI --> Tree["NavTree + NavTreeRow<br/>recursive collapsible tree"]
  UI --> TOC["TableOfContents<br/>nested heading/record outline"]
  UI --> Cycle["CyclingText<br/>rotating placeholder/tagline"]
  UI --> Graph["ForceGraph<br/>interactive SVG force-graph canvas"]
  UI --> Editor["HtmdEditor + htmd.ts<br/>TipTap v3 graphical & source Markdown editor"]

  Tree --> Helical["@cloudvoyant/helical-svelte & @cloudvoyant/helical-ui"]
  Crumbs --> Helical
  TOC --> Helical
  Cycle --> Helical
  Graph --> Helical
  Graph --> D3["d3-force / d3-zoom / d3-selection"]
  Editor --> Helical
  Editor --> TipTap["@tiptap/* v3 + marked"]
```

- `diffwiki-mark/`: brand SVG logo inheriting theme colors via `currentColor`, `--primary`, and `--background`.
- `breadcrumbs/`: renders `BreadcrumbItem[]` with chevron separators and an optional `link` snippet for host router `<a href>` integration.
- `nav-tree/`: recursive `NavTree` / `NavTreeRow` built on Helical `SidebarMenu`, accepting controlled `expandedIds` + `onToggleExpand` and optional `link`, `badge`, and `trailing` snippets.
- `table-of-contents/`: renders nested `TocItem[]` (`value`, `label`, `depth`) with active-section tracking for both article headings and `/meta` provenance record outlines.
- `cycling-text/`: cycles through `phrases` on a configurable `intervalMs` timer.
- `force-graph/`: presentational SVG graph renderer supporting pre-settled `(x, y)` coordinates, hidden O(E) proximity anchors, zoom/pan, node focus/selection/hover callbacks, and `reorientTarget` camera transitions.
- `editor/`: domain-free TipTap v3 + `marked` HTMD codec (`parseHtmd`, `serializeHtmd`, `HtmdUnparsedBlock`, `HtmdReferenceDefinition`) and `HtmdEditor.svelte` graphical editor with formatting toolbar, GFM tables, task lists, Mermaid/code block preservation, and Visual/Markdown source switching.

### Data and Control Flow

```mermaid
sequenceDiagram
  participant Host as apps/wiki Wrapper (e.g. NavTree.svelte / KnowledgeGraph.svelte)
  participant Prim as @diffwiki/ui Primitive
  participant User as Browser User

  Host->>Prim: Pass pure props (nodes, items, expandedIds, snippets)
  Prim-->>User: Render accessible Helical-styled DOM / SVG
  User->>Prim: Toggle folder / select graph node / click link
  Prim->>Host: Emit callback (onToggleExpand, onSelectNode) or invoke link snippet
  Host->>Host: Persist state (sessionStorage) or navigate via SvelteKit router
```

Each component folder follows a consistent three-file split: `<Component>.svelte` (markup and local interaction state), `types.ts` (public prop/item interfaces), and `styles.ts` (Tailwind utility class maps composed with `cn()`).

### Interfaces and Contracts

#### Usage & Core Types (`@diffwiki/ui`)

```svelte
<script lang="ts">
  import { Breadcrumbs, NavTree, TableOfContents, type NavTreeNode, type TocItem } from '@diffwiki/ui';

  let { nodes, toc }: { nodes: NavTreeNode[]; toc: TocItem[] } = $props();
  let expandedIds = $state(new Set<string>());
</script>

<NavTree
  {nodes}
  {expandedIds}
  onToggleExpand={(id, open) => {
    const next = new Set(expandedIds);
    open ? next.add(id) : next.delete(id);
    expandedIds = next;
  }}
>
  {#snippet link({ href, class: cls, content })}
    <a {href} class={cls}>{@render content()}</a>
  {/snippet}
</NavTree>

<TableOfContents items={toc} title="On this page" />
```

```ts
interface NavTreeNode {
  id: string;
  label: string;
  href?: string;
  badge?: Snippet;
  trailing?: Snippet;
  children?: readonly NavTreeNode[];
}

interface BreadcrumbItem {
  label: string;
  href?: string;
}

interface TocItem {
  value: string;
  label: string;
  depth: number;
}

interface ForceGraphNode {
  id: string;
  label: string;
  kind?: 'page' | 'tag';
  x?: number;
  y?: number;
  hidden?: boolean;
}
```

#### Exported Components (`libs/ui/src/index.ts`)

##### `DiffwikiMark`
SVG brand mark accepting `DiffwikiMarkProps` (`SVGAttributes<SVGSVGElement>`). Inherits theme colors via `currentColor`, `--primary`, and `--background`.

##### `Breadcrumbs`
Accepts `{ items: readonly BreadcrumbItem[]; link?: Snippet<[BreadcrumbLinkProps]>; class?: string }`. Renders chevron-separated breadcrumb items with a custom `link` snippet for host routing.

##### `NavTree`
Accepts `{ nodes: readonly NavTreeNode[]; link?; badge?; trailing?; expandedIds?: ReadonlySet<string>; onToggleExpand?: (id: string, open: boolean) => void; class?: string }`. Renders a recursive collapsible tree built on Helical `SidebarMenu`.

##### `TableOfContents`
Accepts `{ items: readonly TocItem[]; title?: string; class?: string }`. Renders nested right-gutter outlines for articles and `/meta` provenance records.

##### `CyclingText`
Accepts `{ phrases: readonly string[]; intervalMs?: number; class?: string }`. Cycles through placeholder or hero phrases on a timer.

##### `ForceGraph`
Accepts `ForceGraphProps` (`nodes`, `edges`, `focus`, `selected`, `hovered`, `reorientTarget`, `width`, `height`, `labels`, `interactive`, `recenterSignal`, and node/layout callbacks). Renders interactive pan/zoom/selection SVG knowledge graphs.

##### `HtmdEditor`, `parseHtmd`, `serializeHtmd`
Accepts `HtmdEditorProps` (`markdown`, `mode`, `allowVisualMode`, `visualDisabledReason`, `placeholder`, `readonly`, `onchange`, `onmodechange`, `onsave`, `class`). `parseHtmd(markdown)` and `serializeHtmd(doc)` synchronously round-trip GFM Markdown (headings, inline marks, links, tables, task lists, fenced code/Mermaid blocks, and lossless `htmdUnparsedBlock` raw HTML).

## Implementation

### Package Structure & Testing

- Private workspace package (`libs/ui/package.json`) consumed directly by `apps/wiki` via Vite/SvelteKit bundling.
- Component invariants (rendering, snippet customization, expansion toggling, accessibility attributes) are verified in `libs/ui/tests/components.spec.ts` via Vitest.

## References

- [`app` (`apps/wiki`) Architecture](app/index.md)
- [App Shell & Layout](app/app-shell.md)
- [Knowledge Graph UI Architecture](diffwiki-graph/ui.md)
- Source: `libs/ui/src/`
