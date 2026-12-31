<script lang="ts">
  import { Maximize2 } from 'lucide-svelte';
  import { ForceGraph, type ForceGraphNode, type ForceGraphPoint } from '@diffwiki/ui';
  import {
    computeGraphRevision,
    DEFAULT_GRAPH_MODE,
    deriveGraphView,
    setCachedGraphLayout,
    toGraphMode,
    type GraphMode,
  } from 'diffwiki-graph/client';
  import { IS_STATIC, loadLocalGraph } from '$lib/data-source';
  import type { LocalGraph } from '$lib/types';
  import GraphOverlay from './GraphOverlay.svelte';

  const MODE_KEY = 'diffwiki:graph-mode';

  let { graph }: { graph: LocalGraph } = $props();

  let open = $state(false);
  let mode = $state<GraphMode>(readStoredMode());
  let asyncGraph = $state<LocalGraph | null>(null);
  let loading = $state(false);

  $effect(() => {
    const incoming = graph;
    if (IS_STATIC || incoming.nodes.length > 0 || !incoming.focus) {
      asyncGraph = null;
      loading = false;
      return;
    }
    let cancelled = false;
    loading = true;
    void loadLocalGraph(incoming.focus)
      .then((loaded) => {
        if (!cancelled) asyncGraph = loaded;
      })
      .catch(() => {
        if (!cancelled) asyncGraph = null;
      })
      .finally(() => {
        if (!cancelled) loading = false;
      });
    return () => {
      cancelled = true;
    };
  });

  const resolvedGraph = $derived<LocalGraph>(asyncGraph ?? graph);

  $effect(() => {
    try {
      window.localStorage.setItem(MODE_KEY, mode);
    } catch {
      /* private mode / storage disabled */
    }
  });

  const graphRevision = $derived(
    resolvedGraph.revision ?? (resolvedGraph.nodes.length > 0 ? computeGraphRevision(resolvedGraph) : undefined),
  );
  const view = $derived(
    deriveGraphView(
      {
        nodes: resolvedGraph.nodes,
        edges: resolvedGraph.edges,
        revision: graphRevision,
        layouts: resolvedGraph.layouts,
      },
      mode,
    ),
  );
  const uiNodes = $derived<ForceGraphNode[]>([
    ...view.nodes.map((n) => ({
      id: n.id,
      label: n.title,
      kind: (n.kind === 'tag' ? 'tag' : 'page') as 'tag' | 'page',
      x: n.x,
      y: n.y,
    })),
    ...view.anchors.map((a) => ({
      id: a.id,
      label: a.id,
      kind: 'tag' as const,
      x: a.x,
      y: a.y,
      hidden: true,
    })),
  ]);

  function handleLayoutSettled(positions: Record<string, ForceGraphPoint>) {
    if (graphRevision) setCachedGraphLayout(graphRevision, mode, positions);
  }

  function readStoredMode(): GraphMode {
    if (typeof window === 'undefined') return DEFAULT_GRAPH_MODE;
    try {
      return toGraphMode(window.localStorage.getItem(MODE_KEY));
    } catch {
      return DEFAULT_GRAPH_MODE;
    }
  }
</script>

<div class="group relative mb-6">
  <button
    type="button"
    onclick={() => (open = true)}
    aria-label="Open knowledge graph"
    class="block w-full overflow-hidden rounded-lg border border-border bg-background transition-colors hover:bg-muted/40"
  >
    {#if view.nodes.length > 0}
      <ForceGraph
        nodes={uiNodes}
        edges={view.edges}
        focus={resolvedGraph.focus}
        width={256}
        height={180}
        class="block h-auto w-full"
        onLayoutSettled={handleLayoutSettled}
      />
    {:else if loading}
      <div class="flex h-[180px] items-center justify-center px-3 text-center text-xs text-muted-foreground">
        Loading graph…
      </div>
    {:else}
      <div class="flex h-[180px] items-center justify-center px-3 text-center text-xs text-muted-foreground">
        No links on this page yet.
      </div>
    {/if}
  </button>
  <button
    type="button"
    onclick={() => (open = true)}
    class="absolute top-1.5 right-1.5 rounded-md bg-background/70 p-1 text-muted-foreground opacity-0 backdrop-blur-sm transition-opacity hover:text-foreground focus:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring group-hover:opacity-100"
    aria-label="Expand knowledge graph"
  >
    <Maximize2 class="size-3.5" aria-hidden="true" />
  </button>
  <GraphOverlay
    {open}
    onOpenChange={(next) => (open = next)}
    localGraph={resolvedGraph}
    focus={resolvedGraph.focus}
    {mode}
    onModeChange={(next) => (mode = next)}
  />
</div>
