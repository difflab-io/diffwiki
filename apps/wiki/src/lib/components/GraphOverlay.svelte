<script lang="ts">
  import { goto } from '$app/navigation';
  import { LocateFixedIcon, XIcon } from 'lucide-svelte';
  import {
    Dialog,
    DialogBackdrop,
    DialogContent,
    DialogDescription,
    DialogDismiss,
    DialogTitle,
  } from '@cloudvoyant/helical-svelte';
  import { ForceGraph, type ForceGraphNode, type ForceGraphPoint } from '@diffwiki/ui';
  import { loadGraph } from '$lib/data-source';
  import { computeGraphRevision, deriveGraphView, setCachedGraphLayout, type GraphMode } from 'diffwiki-graph/client';
  import { withBase } from '$lib/paths';
  import type { LinkGraph, LocalGraph } from '$lib/types';

  type GraphScope = 'local' | 'global';

  const SCOPES: { id: GraphScope; label: string; hint: string }[] = [
    { id: 'local', label: 'Local', hint: 'Show the current page and its immediate linked and co-tagged neighbours' },
    { id: 'global', label: 'Global', hint: 'Show the full precomputed knowledge graph across all pages' },
  ];

  const MODES: { id: GraphMode; label: string; hint: string }[] = [
    {
      id: 'proximity',
      label: 'Links',
      hint: 'Draw only hyperlinks; shared tags stay invisible but pull related pages closer',
    },
    { id: 'hubs', label: 'Tags', hint: 'Show each tag as a hub node linking the pages that carry it' },
  ];

  interface Props {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    localGraph: LocalGraph;
    focus?: string;
    mode: GraphMode;
    onModeChange: (mode: GraphMode) => void;
  }

  let { open, onOpenChange, localGraph, focus, mode, onModeChange }: Props = $props();

  let scope = $state<GraphScope>('local');
  let globalGraph = $state<LinkGraph | null>(null);
  let size = $state({ w: 960, h: 640 });
  let recenter = $state(0);
  let containerEl = $state<HTMLDivElement | null>(null);
  let wasOpen = false;

  $effect(() => {
    if (open && !wasOpen) {
      scope = 'local';
    }
    wasOpen = open;
  });

  $effect(() => {
    const el = containerEl;
    if (!el) return;
    let lastW = 0;
    let lastH = 0;
    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 && h > 0 && (w !== lastW || h !== lastH)) {
        lastW = w;
        lastH = h;
        size = { w, h };
      }
    };
    measure();
    const obs = new ResizeObserver(measure);
    obs.observe(el);
    return () => obs.disconnect();
  });

  $effect(() => {
    if (!open || scope !== 'global') return;
    let cancelled = false;
    void loadGraph()
      .then((g) => {
        if (!cancelled) globalGraph = g;
      })
      .catch(() => {
        if (!cancelled) globalGraph = { nodes: [], edges: [] };
      });
    return () => {
      cancelled = true;
    };
  });

  const activeGraph = $derived<LinkGraph | null>(scope === 'local' ? localGraph : globalGraph);
  const activeRevision = $derived(
    activeGraph
      ? (activeGraph.revision ?? (activeGraph.nodes.length > 0 ? computeGraphRevision(activeGraph) : undefined))
      : undefined,
  );
  const view = $derived(
    activeGraph
      ? deriveGraphView(
          {
            nodes: activeGraph.nodes,
            edges: activeGraph.edges,
            revision: activeRevision,
            layouts: activeGraph.layouts,
          },
          mode,
        )
      : null,
  );
  const nodeMap = $derived(new Map((view?.nodes ?? []).map((n) => [n.id, n])));
  const uiNodes = $derived<ForceGraphNode[]>([
    ...(view?.nodes ?? []).map((n) => ({
      id: n.id,
      label: n.title,
      kind: (n.kind === 'tag' ? 'tag' : 'page') as 'tag' | 'page',
      x: n.x,
      y: n.y,
    })),
    ...(view?.anchors ?? []).map((a) => ({
      id: a.id,
      label: a.id,
      kind: 'tag' as const,
      x: a.x,
      y: a.y,
      hidden: true,
    })),
  ]);

  function handleSelectNode(node: ForceGraphNode) {
    const target = nodeMap.get(node.id);
    if (!target || target.kind === 'tag') return;
    onOpenChange(false);
    const dest = target.slug ? `/${target.wiki}/${target.slug}` : `/${target.wiki}`;
    void goto(withBase(dest));
  }

  function handleLayoutSettled(positions: Record<string, ForceGraphPoint>) {
    if (activeRevision) setCachedGraphLayout(activeRevision, mode, positions);
  }
</script>

<Dialog {open} onOpenChange={(details) => onOpenChange(details.open)}>
  <DialogBackdrop class="bg-black/60" />
  <DialogContent
    class="relative h-[86vh] w-[92vw] max-w-5xl overflow-hidden rounded-xl border border-border bg-background p-0 shadow-2xl"
  >
    <DialogTitle class="sr-only">Knowledge graph</DialogTitle>
    <DialogDescription class="sr-only">
      Interactive knowledge graph of linked pages. Switch between Local and Global scope or click a node to open that
      page.
    </DialogDescription>

    <div bind:this={containerEl} class="absolute inset-0 flex items-center justify-center bg-background">
      {#if view}
        {#if view.nodes.length > 0}
          <ForceGraph
            nodes={uiNodes}
            edges={view.edges}
            {focus}
            width={size.w}
            height={size.h}
            labels
            interactive
            recenterSignal={recenter}
            onSelectNode={handleSelectNode}
            onLayoutSettled={handleLayoutSettled}
          />
        {:else}
          <p class="text-sm text-muted-foreground">
            {scope === 'local' ? 'No links on this page yet.' : 'No links between pages yet.'}
          </p>
        {/if}
      {:else}
        <p class="text-sm text-muted-foreground">Loading graph…</p>
      {/if}
    </div>

    <div class="absolute top-3 right-3 z-10 flex items-center gap-2">
      <div
        role="radiogroup"
        aria-label="Graph scope"
        class="flex rounded-md border border-border/70 bg-background/80 p-0.5 backdrop-blur-sm"
      >
        {#each SCOPES as s (s.id)}
          <button
            type="button"
            role="radio"
            aria-checked={scope === s.id}
            title={s.hint}
            onclick={() => (scope = s.id)}
            class={`rounded px-2 py-0.5 text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-ring ${
              scope === s.id ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {s.label}
          </button>
        {/each}
      </div>
      <div
        role="radiogroup"
        aria-label="Graph mode"
        class="flex rounded-md border border-border/70 bg-background/80 p-0.5 backdrop-blur-sm"
      >
        {#each MODES as m (m.id)}
          <button
            type="button"
            role="radio"
            aria-checked={mode === m.id}
            title={m.hint}
            onclick={() => onModeChange(m.id)}
            class={`rounded px-2 py-0.5 text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-ring ${
              mode === m.id ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {m.label}
          </button>
        {/each}
      </div>
      <button
        type="button"
        onclick={() => (recenter += 1)}
        title="Recenter on the current page and reset zoom"
        aria-label="Recenter on the current page"
        class="inline-flex items-center justify-center rounded-md p-1.5 text-muted-foreground backdrop-blur-sm transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
      >
        <LocateFixedIcon class="size-4" aria-hidden="true" />
      </button>
      <DialogDismiss
        class="static top-auto right-auto inline-flex items-center justify-center rounded-md p-1.5 text-muted-foreground opacity-100 backdrop-blur-sm transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
        aria-label="Close graph"
      >
        <XIcon class="size-4" aria-hidden="true" />
      </DialogDismiss>
    </div>
  </DialogContent>
</Dialog>
