<script lang="ts">
  import { untrack } from 'svelte';
  import { cn } from '@cloudvoyant/helical-ui';
  import { forceGraphStyles } from './styles';
  import type { ForceGraphNode, ForceGraphPoint, ForceGraphProps } from './types';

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

  interface ActiveSimulation {
    stop: () => void;
    alphaTarget: (n: number) => unknown;
    restart: () => void;
  }

  const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
  const MAX_DRAG_SIM_NODES = 120;

  let {
    nodes,
    edges,
    focus,
    selected = null,
    hovered = null,
    reorientTarget = null,
    width,
    height,
    labels = false,
    interactive = false,
    recenterSignal,
    onSelectNode,
    onHoverNode,
    onBackgroundClick,
    onSelectedPositionChange,
    onHoveredPositionChange,
    onLayoutSettled,
    class: className,
  }: ForceGraphProps = $props();

  let svgEl = $state<SVGSVGElement | null>(null);
  let simNodes = $state.raw<SimNode[]>([]);
  let simEdges = $state.raw<SimEdge[]>([]);
  let settled = $state(false);
  let tick = $state(0);
  let colors = $state<Colors>(readColors());
  let hover = $state<string | null>(null);
  let keyboardFocusId = $state<string | null>(null);
  let transform = $state<Transform>({ k: 1, x: 0, y: 0 });
  let userMoved = $state(false);
  let sim: ActiveSimulation | null = null;
  let layoutEpoch = 0;
  let suppressNextNodeClick = false;
  let prevRecenterSignal = untrack(() => recenterSignal);
  let prevGraphKey = '';

  $effect(() => {
    const sig = recenterSignal;
    if (sig === prevRecenterSignal) return;
    prevRecenterSignal = sig;
    userMoved = false;
  });

  $effect(() => {
    const target = reorientTarget;
    if (!target) return;
    const node = untrack(() => simNodes.find((n) => !n.hidden && n.id === target.id));
    if (!node || node.x == null || node.y == null) return;
    const cur = untrack(() => eff);
    const w = untrack(() => width);
    const h = untrack(() => height);
    const k = cur.k;
    userMoved = true;
    transform = { k, x: w / 2 - k * node.x, y: h / 2 - k * node.y };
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
    const graphKey = `${labels ? 1 : 0}|${nodes.map((n) => `${n.id}:${n.x ?? ''},${n.y ?? ''}:${n.hidden ? 1 : 0}`).join(';')}|${edges.map((e) => `${e.source}->${e.target}:${e.render ? 1 : 0}`).join(';')}`;
    if (graphKey === prevGraphKey) return;
    prevGraphKey = graphKey;
    layoutEpoch += 1;
    userMoved = false;
    sim?.stop();
    sim = null;

    const visibleInputs = nodes.filter((n) => !n.hidden);
    const hasPrecomputed =
      visibleInputs.length === 0 || visibleInputs.every((n) => isFiniteCoord(n.x) && isFiniteCoord(n.y));

    const nextNodes: SimNode[] = nodes.map((n, i) => {
      if (isFiniteCoord(n.x) && isFiniteCoord(n.y)) return { ...n, x: n.x, y: n.y };
      const pt = initialPoint(i);
      return { ...n, x: pt.x, y: pt.y };
    });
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

    if (hasPrecomputed) {
      settled = true;
      return () => {
        cancelled = true;
        layoutEpoch += 1;
        sim?.stop();
        sim = null;
      };
    }

    settled = false;
    const showLabels = labels;

    void (async () => {
      const d3 = await import('d3-force');
      if (cancelled) return;
      const simulation = createSimulation(d3, nextNodes, nextEdges, showLabels).stop();
      const ticks = Math.min(200, Math.ceil(Math.log(simulation.alphaMin()) / Math.log(1 - simulation.alphaDecay())));
      simulation.tick(ticks);
      if (cancelled) return;
      settled = true;
      tick += 1;
      onLayoutSettled?.(extractVisiblePositions(nextNodes));
    })();

    return () => {
      cancelled = true;
      layoutEpoch += 1;
      sim?.stop();
      sim = null;
    };
  });

  const autoFit = $derived.by(() => {
    void tick;
    return fitTransform(simNodes, width, height, labels ? 24 : 12, interactive ? 4 : 2.6, focus);
  });

  const eff = $derived(userMoved ? transform : autoFit);
  const nodeZoom = $derived(Math.min(eff.k, labels ? 1.25 : 1.5));

  const nodeView = $derived.by(() => {
    void tick;
    return simNodes
      .filter((n) => !n.hidden)
      .map((n) => {
        const isFocus = n.id === focus;
        const isSelected = n.id === selected;
        const isTag = n.kind === 'tag';
        const baseR = isTag ? (labels ? 5 : 3.5) : isFocus || isSelected ? (labels ? 9 : 6) : labels ? 6 : 4;
        const r = (baseR * nodeZoom) / eff.k;
        const x = n.x ?? 0;
        const y = n.y ?? 0;
        return {
          n,
          isFocus,
          isSelected,
          isTag,
          r,
          x,
          y,
          fill: isTag ? colors.tag : isFocus || isSelected ? colors.focus : colors.node,
        };
      });
  });

  const selectedScreenPoint = $derived.by<ForceGraphPoint | null>(() => {
    if (!selected) return null;
    const item = nodeView.find((v) => v.n.id === selected);
    if (!item) return null;
    return { x: eff.x + item.x * eff.k, y: eff.y + item.y * eff.k };
  });

  const hoveredScreenPoint = $derived.by<ForceGraphPoint | null>(() => {
    if (!hovered || hovered === selected) return null;
    const item = nodeView.find((v) => v.n.id === hovered);
    if (!item) return null;
    return { x: eff.x + item.x * eff.k, y: eff.y + item.y * eff.k };
  });

  $effect(() => {
    onSelectedPositionChange?.(selectedScreenPoint);
  });

  $effect(() => {
    onHoveredPositionChange?.(hoveredScreenPoint);
  });

  const renderedEdges = $derived.by(() => {
    void tick;
    return simEdges
      .filter((e) => e.render)
      .map((e, i) => {
        const s = e.source as SimNode;
        const t = e.target as SimNode;
        const isTag = e.kind === 'tag';
        const touchesSelected = selected != null && (s.id === selected || t.id === selected);
        return {
          key: i,
          x1: s.x ?? 0,
          y1: s.y ?? 0,
          x2: t.x ?? 0,
          y2: t.y ?? 0,
          isTag,
          sw: Math.min(4, 1.1 + 0.8 * (e.weight - 1)) * (touchesSelected ? 1.35 : 1),
          opacity: touchesSelected ? 0.85 : isTag ? Math.min(0.75, 0.35 + 0.12 * e.weight) : 0.45,
        };
      });
  });

  async function ensureDragSimulation(epoch: number): Promise<ActiveSimulation | null> {
    if (epoch !== layoutEpoch) return null;
    if (sim) return sim;
    if (simNodes.length > MAX_DRAG_SIM_NODES) return null;
    const d3 = await import('d3-force');
    if (epoch !== layoutEpoch) return null;
    if (sim) return sim;
    const simulation = createSimulation(d3, simNodes, simEdges, labels)
      .alpha(0.3)
      .on('tick', () => {
        if (epoch === layoutEpoch) tick += 1;
      });
    sim = simulation as unknown as ActiveSimulation;
    return sim;
  }

  function onNodePointerDown(e: PointerEvent, node: SimNode) {
    if (!interactive) return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const svg = svgEl;
    if (!svg) return;
    const epoch = layoutEpoch;
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    let dragged = false;
    suppressNextNodeClick = false;
    const toLocal = (clientX: number, clientY: number) => {
      const rect = svg.getBoundingClientRect();
      const t = eff;
      const sx = ((clientX - rect.left) / rect.width) * width;
      const sy = ((clientY - rect.top) / rect.height) * height;
      return { x: (sx - t.x) / t.k, y: (sy - t.y) / t.k };
    };
    let dragging = false;

    const move = (ev: PointerEvent) => {
      if (!dragged) {
        if (Math.hypot(ev.clientX - startClientX, ev.clientY - startClientY) <= 4) return;
        dragged = true;
        dragging = true;
        suppressNextNodeClick = true;
        transform = { ...eff };
        userMoved = true;
        const start = toLocal(startClientX, startClientY);
        node.fx = start.x;
        node.fy = start.y;
        void ensureDragSimulation(epoch).then((activeSim) => {
          if (!activeSim || epoch !== layoutEpoch) return;
          if (dragging) {
            activeSim.alphaTarget(0.3);
            activeSim.restart();
          } else {
            activeSim.alphaTarget(0);
          }
        });
      }
      const p = toLocal(ev.clientX, ev.clientY);
      node.fx = p.x;
      node.fy = p.y;
      if (!sim) {
        node.x = p.x;
        node.y = p.y;
        tick += 1;
      }
    };
    const up = () => {
      if (dragging) {
        dragging = false;
        node.fx = null;
        node.fy = null;
        sim?.alphaTarget(0);
      }
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  function centerOnNode(node: SimNode) {
    if (node.x == null || node.y == null) return;
    const cur = eff;
    const k = cur.k;
    userMoved = true;
    transform = { k, x: width / 2 - k * node.x, y: height / 2 - k * node.y };
  }

  function onNodeClick(node: SimNode) {
    if (suppressNextNodeClick) {
      suppressNextNodeClick = false;
      return;
    }
    if (node.kind === 'tag') return;
    if (interactive) centerOnNode(node);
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
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 4) {
        moved = true;
      }
      if (!moved) return;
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
      if (!moved) onBackgroundClick?.();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  function createSimulation(
    d3: typeof import('d3-force'),
    nextNodes: SimNode[],
    nextEdges: SimEdge[],
    showLabels: boolean,
  ) {
    return d3
      .forceSimulation(nextNodes as never)
      .force(
        'link',
        d3
          .forceLink(nextEdges as never)
          .id((d) => (d as SimNode).id)
          .distance((e) => {
            const edge = e as SimEdge;
            const base = edge.kind === 'tag' && !edge.render ? (showLabels ? 70 : 38) : showLabels ? 90 : 46;
            return base / Math.sqrt(Math.max(edge.weight, 0.05));
          })
          .strength((e) => {
            const edge = e as SimEdge;
            return edge.kind === 'tag' && !edge.render
              ? Math.min(0.45, 0.08 + 0.35 * edge.weight)
              : Math.min(0.7, 0.16 + 0.14 * edge.weight);
          }),
      )
      .force(
        'charge',
        d3.forceManyBody().strength((d) => ((d as SimNode).hidden ? -30 : showLabels ? -240 : -90)),
      )
      .force('center', d3.forceCenter(0, 0))
      .force(
        'collide',
        d3.forceCollide((d) => ((d as SimNode).hidden ? 0 : showLabels ? 28 : 14)),
      );
  }

  function isFiniteCoord(v: number | undefined): v is number {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function initialPoint(index: number): ForceGraphPoint {
    const radius = 10 * Math.sqrt(index + 0.5);
    const angle = index * GOLDEN_ANGLE;
    return { x: radius * Math.cos(angle), y: radius * Math.sin(angle) };
  }

  function extractVisiblePositions(allNodes: SimNode[]): Record<string, ForceGraphPoint> {
    const out: Record<string, ForceGraphPoint> = {};
    for (const node of allNodes) {
      if (node.hidden) continue;
      if (isFiniteCoord(node.x) && isFiniteCoord(node.y)) {
        out[node.id] = {
          x: Math.round(node.x * 10) / 10,
          y: Math.round(node.y * 10) / 10,
        };
      }
    }
    return out;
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
    const pts = allNodes.filter((n) => !n.hidden && n.x != null && n.y != null);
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
  data-graph-settled={settled ? 'true' : 'false'}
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
            onpointerenter={() => {
              hover = item.n.id;
              onHoverNode?.(item.n);
            }}
            onpointerleave={() => {
              if (hover === item.n.id) {
                hover = null;
                onHoverNode?.(null);
              }
            }}
          >
            <title>{item.n.label}</title>
          </rect>
        {:else}
          {#if item.isSelected || item.n.id === keyboardFocusId}
            <circle
              r={item.r * 1.6}
              fill="none"
              stroke={colors.focus}
              stroke-width={1.5}
              opacity={0.55}
              vector-effect="non-scaling-stroke"
              style="pointer-events: none"
            />
          {/if}
          <circle
            r={item.r}
            role="button"
            tabindex={0}
            aria-label={item.n.label}
            fill={item.fill}
            opacity={item.n.id === hover || item.isFocus || item.isSelected ? 1 : 0.85}
            stroke={colors.text}
            stroke-width={0.75}
            vector-effect="non-scaling-stroke"
            style="cursor: pointer; outline: none"
            onfocus={(ev) => {
              if ((ev.currentTarget as Element).matches(':focus-visible')) {
                keyboardFocusId = item.n.id;
              }
            }}
            onblur={() => {
              if (keyboardFocusId === item.n.id) keyboardFocusId = null;
            }}
            onpointerdown={(ev) => onNodePointerDown(ev, item.n)}
            onclick={() => onNodeClick(item.n)}
            onkeydown={(ev) => {
              if (ev.key === 'Enter' || ev.key === ' ') {
                ev.preventDefault();
                onNodeClick(item.n);
              }
            }}
            onpointerenter={() => {
              hover = item.n.id;
              onHoverNode?.(item.n);
            }}
            onpointerleave={() => {
              if (hover === item.n.id) {
                hover = null;
                onHoverNode?.(null);
              }
            }}
          >
            <title>{item.n.label}</title>
          </circle>
        {/if}
      </g>
    {/each}
  </g>
</svg>
