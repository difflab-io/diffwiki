<script lang="ts">
  import { cn } from '@cloudvoyant/helical-ui';
  import { forceGraphStyles } from './styles';
  import type { ForceGraphNode, ForceGraphProps } from './types';

  interface SimNode extends ForceGraphNode {
    x?: number;
    y?: number;
    fx?: number | null;
    fy?: number | null;
  }

  interface SimEdge {
    source: SimNode | string;
    target: SimNode | string;
    kind: 'link' | 'tag';
    weight: number;
    render: boolean;
  }

  interface Transform {
    k: number;
    x: number;
    y: number;
  }

  interface Colors {
    node: string;
    focus: string;
    tag: string;
    muted: string;
    edge: string;
    text: string;
  }

  let {
    nodes,
    edges,
    focus,
    width,
    height,
    labels = false,
    interactive = false,
    recenterSignal,
    onSelectNode,
    class: className,
  }: ForceGraphProps = $props();

  let svgEl = $state<SVGSVGElement | null>(null);
  let simNodes = $state.raw<SimNode[]>([]);
  let simEdges = $state.raw<SimEdge[]>([]);
  let tick = $state(0);
  let colors = $state<Colors>(readColors());
  let hover = $state<string | null>(null);
  let transform = $state<Transform>({ k: 1, x: 0, y: 0 });
  let userMoved = $state(false);
  let sim: { stop: () => void; alphaTarget: (n: number) => unknown; restart: () => void } | null = null;

  $effect(() => {
    void recenterSignal;
    userMoved = false;
  });

  $effect(() => {
    colors = readColors();
    const obs = new MutationObserver(() => {
      colors = readColors();
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  });

  $effect(() => {
    let cancelled = false;
    userMoved = false;
    const nextNodes: SimNode[] = nodes.map((n) => ({ ...n }));
    const byId = new Map(nextNodes.map((n) => [n.id, n]));
    const nextEdges: SimEdge[] = edges
      .filter((e) => byId.has(e.source) && byId.has(e.target))
      .map((e) => ({
        source: byId.get(e.source)!,
        target: byId.get(e.target)!,
        kind: e.kind,
        weight: e.weight,
        render: e.render,
      }));
    simNodes = nextNodes;
    simEdges = nextEdges;
    const w = width;
    const h = height;
    const showLabels = labels;

    void (async () => {
      const d3 = await import('d3-force');
      if (cancelled) return;
      const simulation = d3
        .forceSimulation(nextNodes as never)
        .force(
          'link',
          d3
            .forceLink(nextEdges as never)
            .id((d) => (d as SimNode).id)
            .distance((e) => (showLabels ? 90 : 46) / Math.sqrt((e as SimEdge).weight))
            .strength((e) => Math.min(0.7, 0.16 + 0.14 * (e as SimEdge).weight)),
        )
        .force('charge', d3.forceManyBody().strength(showLabels ? -240 : -90))
        .force('center', d3.forceCenter(w / 2, h / 2))
        .force('collide', d3.forceCollide(showLabels ? 28 : 14))
        .on('tick', () => {
          if (!cancelled) tick += 1;
        });
      sim = simulation as unknown as typeof sim;
    })();

    return () => {
      cancelled = true;
      sim?.stop();
      sim = null;
    };
  });

  const autoFit = $derived.by(() => {
    void tick;
    return fitTransform(simNodes, width, height, labels ? 24 : 12, interactive ? 4 : 2.6, focus);
  });

  const eff = $derived(userMoved ? transform : autoFit);
  const showAllLabels = $derived(interactive && userMoved && eff.k >= 1.4);
  const labelSize = $derived(labels ? 10 : 8);
  const nodeZoom = $derived(Math.min(eff.k, labels ? 1.25 : 1.5));

  const nodeView = $derived.by(() => {
    void tick;
    return simNodes.map((n) => {
      const isFocus = n.id === focus;
      const isTag = n.kind === 'tag';
      const baseR = isTag ? (labels ? 5 : 3.5) : isFocus ? (labels ? 9 : 6) : labels ? 6 : 4;
      const r = (baseR * nodeZoom) / eff.k;
      const x = n.x ?? width / 2;
      const y = n.y ?? height / 2;
      return {
        n,
        isFocus,
        isTag,
        r,
        visualR: baseR * nodeZoom,
        x,
        y,
        fill: isTag ? colors.tag : isFocus ? colors.focus : colors.node,
        showLabel: n.id === hover || (interactive && isFocus) || showAllLabels,
      };
    });
  });

  const renderedEdges = $derived.by(() => {
    void tick;
    return simEdges
      .filter((e) => e.render)
      .map((e, i) => {
        const s = e.source as SimNode;
        const t = e.target as SimNode;
        const isTag = e.kind === 'tag';
        return {
          key: i,
          x1: s.x ?? width / 2,
          y1: s.y ?? height / 2,
          x2: t.x ?? width / 2,
          y2: t.y ?? height / 2,
          isTag,
          sw: Math.min(4, 1.1 + 0.8 * (e.weight - 1)),
          opacity: isTag ? Math.min(0.75, 0.35 + 0.12 * e.weight) : 0.45,
        };
      });
  });

  function onNodePointerDown(e: PointerEvent, node: SimNode) {
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const svg = svgEl;
    if (!svg) return;
    transform = { ...eff };
    userMoved = true;
    const toLocal = (clientX: number, clientY: number) => {
      const rect = svg.getBoundingClientRect();
      const t = eff;
      const sx = ((clientX - rect.left) / rect.width) * width;
      const sy = ((clientY - rect.top) / rect.height) * height;
      return { x: (sx - t.x) / t.k, y: (sy - t.y) / t.k };
    };
    const start = toLocal(e.clientX, e.clientY);
    node.fx = start.x;
    node.fy = start.y;
    sim?.alphaTarget(0.3);
    sim?.restart();
    const move = (ev: PointerEvent) => {
      const p = toLocal(ev.clientX, ev.clientY);
      node.fx = p.x;
      node.fy = p.y;
    };
    const up = () => {
      node.fx = null;
      node.fy = null;
      sim?.alphaTarget(0);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  function onNodeClick(node: SimNode) {
    if (node.kind === 'tag') return;
    onSelectNode?.(node);
  }

  function onWheel(e: WheelEvent) {
    if (!interactive) return;
    e.preventDefault();
    const svg = svgEl;
    if (!svg) return;
    const cur = eff;
    const k = Math.min(6, Math.max(0.1, cur.k * Math.exp(-e.deltaY * 0.0016)));
    const rect = svg.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * width;
    const py = ((e.clientY - rect.top) / rect.height) * height;
    const x = px - (px - cur.x) * (k / cur.k);
    const y = py - (py - cur.y) * (k / cur.k);
    userMoved = true;
    transform = { k, x, y };
  }

  function onBackgroundPointerDown(e: PointerEvent) {
    if (!interactive) return;
    const svg = svgEl;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const scaleX = width / rect.width;
    const scaleY = height / rect.height;
    const startX = e.clientX;
    const startY = e.clientY;
    const t0 = { ...eff };
    const move = (ev: PointerEvent) => {
      userMoved = true;
      transform = {
        k: t0.k,
        x: t0.x + (ev.clientX - startX) * scaleX,
        y: t0.y + (ev.clientY - startY) * scaleY,
      };
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  function readColors(): Colors {
    if (typeof window === 'undefined') {
      return { node: '#888', focus: '#3b82f6', tag: '#c08a3e', muted: '#aaa', edge: '#8a8a8a', text: '#111' };
    }
    const s = getComputedStyle(document.documentElement);
    const v = (name: string, fallback: string) => s.getPropertyValue(name).trim() || fallback;
    return {
      node: v('--muted-foreground', '#888'),
      focus: v('--primary', '#3b82f6'),
      tag: '#c08a3e',
      muted: v('--muted-foreground', '#aaa'),
      edge: v('--muted-foreground', '#8a8a8a'),
      text: v('--foreground', '#111'),
    };
  }

  function fitTransform(
    allNodes: SimNode[],
    w: number,
    h: number,
    pad: number,
    maxK: number,
    focusId?: string,
  ): Transform {
    const pts = allNodes.filter((n) => n.x != null && n.y != null);
    if (pts.length === 0) return { k: 1, x: 0, y: 0 };

    const focusNode = focusId ? pts.find((n) => n.id === focusId) : undefined;
    if (focusNode) {
      let rx = 1;
      let ry = 1;
      for (const n of pts) {
        rx = Math.max(rx, Math.abs(n.x! - focusNode.x!));
        ry = Math.max(ry, Math.abs(n.y! - focusNode.y!));
      }
      const k = Math.min(maxK, (w - 2 * pad) / (2 * rx), (h - 2 * pad) / (2 * ry));
      return { k, x: w / 2 - k * focusNode.x!, y: h / 2 - k * focusNode.y! };
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of pts) {
      if (n.x! < minX) minX = n.x!;
      if (n.x! > maxX) maxX = n.x!;
      if (n.y! < minY) minY = n.y!;
      if (n.y! > maxY) maxY = n.y!;
    }
    const gw = Math.max(maxX - minX, 1);
    const gh = Math.max(maxY - minY, 1);
    const k = Math.min(maxK, (w - 2 * pad) / gw, (h - 2 * pad) / gh);
    return { k, x: w / 2 - k * ((minX + maxX) / 2), y: h / 2 - k * ((minY + maxY) / 2) };
  }
</script>

<svg
  bind:this={svgEl}
  {width}
  {height}
  viewBox={`0 0 ${width} ${height}`}
  role="img"
  aria-label="Knowledge graph"
  class={cn(forceGraphStyles.svg, className)}
  onwheel={onWheel}
  onpointerdown={onBackgroundPointerDown}
  ondblclick={interactive ? () => (userMoved = false) : undefined}
>
  <g transform={`translate(${eff.x} ${eff.y}) scale(${eff.k})`}>
    {#each renderedEdges as edge (edge.key)}
      <line
        x1={edge.x1}
        y1={edge.y1}
        x2={edge.x2}
        y2={edge.y2}
        stroke={edge.isTag ? colors.tag : colors.edge}
        stroke-width={edge.sw}
        stroke-dasharray={edge.isTag ? '3 3' : undefined}
        opacity={edge.opacity}
        vector-effect="non-scaling-stroke"
      />
    {/each}
    {#each nodeView as item (item.n.id)}
      <g transform={`translate(${item.x} ${item.y})`}>
        {#if item.isTag}
          <rect
            role="img"
            aria-label={item.n.label}
            x={-item.r}
            y={-item.r}
            width={item.r * 2}
            height={item.r * 2}
            transform="rotate(45)"
            rx={1}
            fill={item.fill}
            opacity={item.n.id === hover || item.isFocus ? 1 : 0.85}
            stroke={colors.text}
            stroke-width={0.75}
            vector-effect="non-scaling-stroke"
            style="cursor: default"
            onpointerdown={(ev) => onNodePointerDown(ev, item.n)}
            onpointerenter={() => (hover = item.n.id)}
            onpointerleave={() => {
              if (hover === item.n.id) hover = null;
            }}
          >
            <title>{item.n.label}</title>
          </rect>
        {:else}
          <circle
            r={item.r}
            role="button"
            tabindex={0}
            aria-label={item.n.label}
            fill={item.fill}
            opacity={item.n.id === hover || item.isFocus ? 1 : 0.85}
            stroke={colors.text}
            stroke-width={0.75}
            vector-effect="non-scaling-stroke"
            style="cursor: pointer"
            onpointerdown={(ev) => onNodePointerDown(ev, item.n)}
            onclick={() => onNodeClick(item.n)}
            onkeydown={(ev) => {
              if (ev.key === 'Enter' || ev.key === ' ') {
                ev.preventDefault();
                onNodeClick(item.n);
              }
            }}
            onpointerenter={() => (hover = item.n.id)}
            onpointerleave={() => {
              if (hover === item.n.id) hover = null;
            }}
          >
            <title>{item.n.label}</title>
          </circle>
        {/if}
      </g>
    {/each}
  </g>
  <g>
    {#each nodeView.filter((v) => v.showLabel) as item (item.n.id)}
      <text
        x={eff.x + item.x * eff.k}
        y={eff.y + item.y * eff.k + item.visualR + labelSize + 1}
        text-anchor="middle"
        font-size={labelSize}
        fill={item.isTag ? colors.tag : colors.text}
        style="pointer-events: none"
      >
        {item.n.label}
      </text>
    {/each}
  </g>
</svg>
