<script lang="ts">
  import { goto } from '$app/navigation';
  import { Maximize2 } from 'lucide-svelte';
  import { ForceGraph, type ForceGraphNode } from '@diffwiki/ui';
  import { DEFAULT_GRAPH_MODE, deriveGraphView, toGraphMode, type GraphMode } from 'diffwiki-graph/client';
  import { withBase } from '$lib/paths';
  import type { LocalGraph } from '$lib/types';
  import GraphOverlay from './GraphOverlay.svelte';

  const MODE_KEY = 'diffwiki:graph-mode';

  let { graph }: { graph: LocalGraph } = $props();

  let open = $state(false);
  let mode = $state<GraphMode>(readStoredMode());

  $effect(() => {
    try {
      window.localStorage.setItem(MODE_KEY, mode);
    } catch {
      /* private mode / storage disabled */
    }
  });

  const view = $derived(deriveGraphView({ nodes: graph.nodes, edges: graph.edges }, mode));
  const nodeMap = $derived(new Map(view.nodes.map((n) => [n.id, n])));
  const uiNodes = $derived<ForceGraphNode[]>(
    view.nodes.map((n) => ({ id: n.id, label: n.title, kind: n.kind === 'tag' ? 'tag' : 'page' })),
  );

  function handleSelectNode(node: ForceGraphNode) {
    const target = nodeMap.get(node.id);
    if (!target || target.kind === 'tag') return;
    const dest = target.slug ? `/${target.wiki}/${target.slug}` : `/${target.wiki}`;
    void goto(withBase(dest));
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
    {#if uiNodes.length > 0}
      <ForceGraph
        nodes={uiNodes}
        edges={view.edges}
        focus={graph.focus}
        width={256}
        height={180}
        onSelectNode={handleSelectNode}
      />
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
    focus={graph.focus}
    {mode}
    onModeChange={(next) => (mode = next)}
  />
</div>
