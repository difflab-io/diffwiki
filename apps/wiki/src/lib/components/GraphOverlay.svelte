<script lang="ts">
  import { goto } from '$app/navigation';
  import { ChevronLeftIcon, ChevronRightIcon, ExternalLinkIcon, LocateFixedIcon, XIcon } from 'lucide-svelte';
  import {
    Dialog,
    DialogBackdrop,
    DialogContent,
    DialogDescription,
    DialogDismiss,
    DialogTitle,
  } from '@cloudvoyant/helical-svelte';
  import { ForceGraph, type ForceGraphNode, type ForceGraphPoint, type ForceGraphReorientTarget } from '@diffwiki/ui';
  import { loadGraph } from '$lib/data-source';
  import { computeGraphRevision, deriveGraphView, setCachedGraphLayout, type GraphMode } from 'diffwiki-graph/client';
  import { withBase } from '$lib/paths';
  import type { LinkGraph, LocalGraph } from '$lib/types';

  type GraphScope = 'local' | 'global';

  interface PopoverCard {
    id: string;
    title: string;
    kindLabel: string;
    href: string | null;
    isCurrent: boolean;
  }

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
  let selectedId = $state<string | null>(null);
  let hoveredId = $state<string | null>(null);
  let selectedAnchor = $state<ForceGraphPoint | null>(null);
  let hoveredAnchor = $state<ForceGraphPoint | null>(null);
  let history = $state<string[]>([]);
  let historyIndex = $state(-1);
  let reorientTarget = $state<ForceGraphReorientTarget | null>(null);
  let size = $state({ w: 960, h: 640 });
  let recenter = $state(0);
  let containerEl = $state<HTMLDivElement | null>(null);
  let wasOpen = false;
  let reorientSeq = 0;
  let hoverLeaveTimer: ReturnType<typeof setTimeout> | null = null;

  $effect(() => {
    if (open && !wasOpen) {
      scope = 'local';
      resetNavigation(focus ?? null);
    } else if (!open && wasOpen) {
      resetNavigation(null);
    }
    wasOpen = open;
  });

  $effect(() => {
    return () => {
      cancelHoverLeave();
    };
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

  const canGoBack = $derived(historyIndex > 0);
  const canGoForward = $derived(historyIndex >= 0 && historyIndex < history.length - 1);
  const selectedCard = $derived(buildCard(selectedId));
  const hoveredCard = $derived(hoveredId && hoveredId !== selectedId ? buildCard(hoveredId) : null);
  const selectedTooltipStyle = $derived(toTooltipStyle(selectedAnchor));
  const hoveredTooltipStyle = $derived(toTooltipStyle(hoveredAnchor));

  function buildCard(id: string | null): PopoverCard | null {
    if (!id) return null;
    const target = nodeMap.get(id);
    if (!target) return null;
    if (target.kind === 'tag') {
      return {
        id: target.id,
        title: target.title,
        kindLabel: 'Topic',
        href: null,
        isCurrent: false,
      };
    }
    const dest = target.slug ? `/${target.wiki}/${target.slug}` : `/${target.wiki}`;
    const isCurrent = target.id === focus;
    return {
      id: target.id,
      title: target.title,
      kindLabel: isCurrent ? 'Current page' : 'Page',
      href: withBase(dest),
      isCurrent,
    };
  }

  function toTooltipStyle(anchor: ForceGraphPoint | null): string | null {
    if (!anchor) return null;
    const left = Math.min(Math.max(anchor.x, 128), Math.max(128, size.w - 128));
    const top = Math.min(Math.max(anchor.y - 18, 64), Math.max(64, size.h - 24));
    return `left: ${left}px; top: ${top}px;`;
  }

  function cancelHoverLeave() {
    if (hoverLeaveTimer !== null) {
      clearTimeout(hoverLeaveTimer);
      hoverLeaveTimer = null;
    }
  }

  function resetNavigation(initialSelection: string | null) {
    cancelHoverLeave();
    selectedId = initialSelection;
    hoveredId = null;
    selectedAnchor = null;
    hoveredAnchor = null;
    reorientTarget = null;
    history = focus ? [focus] : [];
    historyIndex = focus ? 0 : -1;
  }

  function handleHoverNode(node: ForceGraphNode | null) {
    cancelHoverLeave();
    if (node) {
      hoveredId = node.id;
      return;
    }
    hoverLeaveTimer = setTimeout(() => {
      hoverLeaveTimer = null;
      hoveredId = null;
    }, 140);
  }

  function handleSelectNode(node: ForceGraphNode) {
    const target = nodeMap.get(node.id);
    if (!target || target.kind === 'tag') return;
    cancelHoverLeave();
    hoveredId = null;
    if (historyIndex === -1 && focus && focus !== target.id) {
      history = [focus, target.id];
      historyIndex = 1;
    } else if (history[historyIndex] !== target.id) {
      history = [...history.slice(0, historyIndex + 1), target.id];
      historyIndex = history.length - 1;
    }
    selectedId = target.id;
    reorientTarget = { id: target.id, seq: ++reorientSeq };
  }

  function handleGoBack() {
    if (!canGoBack) return;
    cancelHoverLeave();
    hoveredId = null;
    historyIndex -= 1;
    const targetId = history[historyIndex];
    selectedId = targetId;
    reorientTarget = { id: targetId, seq: ++reorientSeq };
  }

  function handleGoForward() {
    if (!canGoForward) return;
    cancelHoverLeave();
    hoveredId = null;
    historyIndex += 1;
    const targetId = history[historyIndex];
    selectedId = targetId;
    reorientTarget = { id: targetId, seq: ++reorientSeq };
  }

  function handleVisit(href: string | null) {
    if (!href) return;
    resetNavigation(null);
    onOpenChange(false);
    void goto(href);
  }

  function handleSwitchScope(next: GraphScope) {
    if (next === scope) return;
    scope = next;
    resetNavigation(focus ?? null);
  }

  function handleRecenter() {
    cancelHoverLeave();
    hoveredId = null;
    if (focus && history[historyIndex] !== focus) {
      history = [...history.slice(0, historyIndex + 1), focus];
      historyIndex = history.length - 1;
    }
    selectedId = focus ?? null;
    reorientTarget = null;
    recenter += 1;
  }

  function handleLayoutSettled(positions: Record<string, ForceGraphPoint>) {
    if (activeRevision) setCachedGraphLayout(activeRevision, mode, positions);
  }
</script>

{#snippet nodePopover(
  card: PopoverCard,
  style: string,
  testId: string,
  zClass: string,
  onEnter?: () => void,
  onLeave?: () => void,
)}
  <div
    data-testid={testId}
    role="group"
    aria-label={`Actions for ${card.title}`}
    {style}
    onpointerenter={onEnter}
    onpointerleave={onLeave}
    class={`absolute ${zClass} w-60 -translate-x-1/2 -translate-y-full rounded-lg border border-border bg-popover/95 p-2.5 text-popover-foreground shadow-lg backdrop-blur-sm`}
  >
    <div class="flex items-center justify-between gap-2">
      <span class="text-[11px] font-medium text-muted-foreground">{card.kindLabel}</span>
      {#if card.href}
        <a
          href={card.href}
          target="_blank"
          rel="noopener noreferrer"
          title="Open in new tab"
          aria-label="Open in new tab"
          class="inline-flex items-center justify-center rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
        >
          <ExternalLinkIcon class="size-3.5" aria-hidden="true" />
        </a>
      {/if}
    </div>
    {#if card.href && !card.isCurrent}
      <p class="mt-1 break-words text-xs font-semibold leading-snug text-foreground">
        <button
          type="button"
          onclick={() => handleVisit(card.href)}
          title={`Visit ${card.title}`}
          class="inline cursor-pointer text-left hover:underline focus:underline focus:outline-none"
        >
          {card.title}
        </button>
      </p>
    {:else}
      <p class="mt-1 break-words text-xs font-semibold leading-snug text-foreground">{card.title}</p>
    {/if}
  </div>
{/snippet}

<Dialog {open} onOpenChange={(details) => onOpenChange(details.open)}>
  <DialogBackdrop class="bg-black/60" />
  <DialogContent
    class="relative h-[86vh] w-[92vw] max-w-5xl overflow-hidden rounded-xl border border-border bg-background p-0 shadow-2xl"
  >
    <DialogTitle class="sr-only">Knowledge graph</DialogTitle>
    <DialogDescription class="sr-only">
      Interactive knowledge graph of linked pages. Switch between Local and Global scope or hover and click nodes to
      inspect and navigate.
    </DialogDescription>

    <div bind:this={containerEl} class="absolute inset-0 flex items-center justify-center bg-background">
      {#if view}
        {#if view.nodes.length > 0}
          <ForceGraph
            nodes={uiNodes}
            edges={view.edges}
            {focus}
            selected={selectedId}
            hovered={hoveredId}
            {reorientTarget}
            width={size.w}
            height={size.h}
            labels
            interactive
            recenterSignal={recenter}
            onSelectNode={handleSelectNode}
            onHoverNode={handleHoverNode}
            onBackgroundClick={() => {
              cancelHoverLeave();
              selectedId = null;
              hoveredId = null;
            }}
            onSelectedPositionChange={(pt) => {
              selectedAnchor = pt;
            }}
            onHoveredPositionChange={(pt) => {
              hoveredAnchor = pt;
            }}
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

      {#if selectedCard && selectedTooltipStyle}
        {@render nodePopover(selectedCard, selectedTooltipStyle, 'graph-node-tooltip', 'z-20')}
      {/if}
      {#if hoveredCard && hoveredTooltipStyle}
        {@render nodePopover(hoveredCard, hoveredTooltipStyle, 'graph-hover-tooltip', 'z-30', cancelHoverLeave, () =>
          handleHoverNode(null),
        )}
      {/if}
    </div>

    <div role="group" aria-label="Graph node history" class="absolute top-3 left-3 z-10 flex items-center gap-1">
      <button
        type="button"
        onclick={handleGoBack}
        disabled={!canGoBack}
        title="Previous node"
        aria-label="Previous graph node"
        class="inline-flex items-center justify-center rounded-md p-1.5 text-muted-foreground backdrop-blur-sm transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:pointer-events-none disabled:opacity-40"
      >
        <ChevronLeftIcon class="size-4" aria-hidden="true" />
      </button>
      <button
        type="button"
        onclick={handleGoForward}
        disabled={!canGoForward}
        title="Next node"
        aria-label="Next graph node"
        class="inline-flex items-center justify-center rounded-md p-1.5 text-muted-foreground backdrop-blur-sm transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:pointer-events-none disabled:opacity-40"
      >
        <ChevronRightIcon class="size-4" aria-hidden="true" />
      </button>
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
            onclick={() => handleSwitchScope(s.id)}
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
        onclick={handleRecenter}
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
