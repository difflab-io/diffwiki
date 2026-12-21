import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation } from 'd3-force';
import { computeGraphRevision } from '../client/cache';
import type { GraphLayouts, GraphPoint, LinkGraph } from '../client/types';
import { deriveGraphView, type GraphMode } from '../client/view';

// types -----------------------------------------------------------------------

interface LayoutSimNode {
  id: string;
  anchor: boolean;
  x: number;
  y: number;
  vx?: number;
  vy?: number;
}

interface LayoutSimEdge {
  source: string | LayoutSimNode;
  target: string | LayoutSimNode;
  kind: 'link' | 'tag';
  weight: number;
}

// api -------------------------------------------------------------------------

/**
 * Deterministically compute settled (x, y) node coordinates for a single graph mode
 * using synchronous `d3-force` ticks with O(E) bipartite anchors in `proximity` mode.
 */
export function computeGraphLayout(graph: LinkGraph, mode: GraphMode): Record<string, GraphPoint> {
  const canonical: LinkGraph = {
    nodes: [...graph.nodes].sort((a, b) => compareStr(a.id, b.id)),
    edges: [...graph.edges].sort(compareEdge),
  };
  const view = deriveGraphView(canonical, mode);
  if (view.nodes.length === 0) return {};

  const simNodes: LayoutSimNode[] = [
    ...view.nodes.map((n, i) => ({ id: n.id, anchor: false, ...initialPoint(i) })),
    ...view.anchors.map((a, i) => ({ id: a.id, anchor: true, ...initialPoint(view.nodes.length + i) })),
  ];
  const nodeIds = new Set(simNodes.map((n) => n.id));
  const simEdges: LayoutSimEdge[] = view.edges
    .filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target))
    .map((e) => ({ source: e.source, target: e.target, kind: e.kind, weight: e.weight }));

  const simulation = forceSimulation(simNodes)
    .force(
      'link',
      forceLink<LayoutSimNode, LayoutSimEdge>(simEdges)
        .id((d) => d.id)
        .distance((e) => (e.kind === 'tag' && mode === 'proximity' ? 70 : 90) / Math.sqrt(Math.max(e.weight, 0.05)))
        .strength((e) =>
          e.kind === 'tag' && mode === 'proximity'
            ? Math.min(0.45, 0.08 + 0.35 * e.weight)
            : Math.min(0.7, 0.16 + 0.14 * e.weight),
        ),
    )
    .force(
      'charge',
      forceManyBody<LayoutSimNode>().strength((d) => (d.anchor ? -30 : -240)),
    )
    .force('center', forceCenter(0, 0))
    .force(
      'collide',
      forceCollide<LayoutSimNode>((d) => (d.anchor ? 0 : 28)),
    )
    .stop();

  const ticks = Math.ceil(Math.log(simulation.alphaMin()) / Math.log(1 - simulation.alphaDecay()));
  simulation.tick(ticks);

  const positions: Record<string, GraphPoint> = {};
  for (const node of simNodes) {
    if (node.anchor) continue;
    positions[node.id] = { x: roundCoord(node.x), y: roundCoord(node.y) };
  }
  return positions;
}

/**
 * Compute (or return cached) deterministic settled layouts for both `proximity`
 * and `hubs` modes, cached in memory by graph content revision.
 */
export function computeGraphLayouts(graph: LinkGraph): GraphLayouts {
  const revision = graph.revision ?? computeGraphRevision(graph);
  const hit = serverLayoutCache.get(revision);
  if (hit) {
    serverLayoutCache.delete(revision);
    serverLayoutCache.set(revision, hit);
    return hit;
  }

  const layouts: GraphLayouts = {
    proximity: computeGraphLayout(graph, 'proximity'),
    hubs: computeGraphLayout(graph, 'hubs'),
  };
  serverLayoutCache.set(revision, layouts);
  if (serverLayoutCache.size > MAX_SERVER_CACHE_ENTRIES) {
    const oldest = serverLayoutCache.keys().next().value;
    if (oldest !== undefined) serverLayoutCache.delete(oldest);
  }
  return layouts;
}

/** Clear the in-memory server layout cache (called by `invalidateLinkGraph()` and tests). */
export function clearServerLayoutCache(): void {
  serverLayoutCache.clear();
}

// helpers ---------------------------------------------------------------------

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const MAX_SERVER_CACHE_ENTRIES = 16;
const serverLayoutCache = new Map<string, GraphLayouts>();

function initialPoint(index: number): GraphPoint {
  const radius = 10 * Math.sqrt(index + 0.5);
  const angle = index * GOLDEN_ANGLE;
  return { x: radius * Math.cos(angle), y: radius * Math.sin(angle) };
}

function roundCoord(value: number): number {
  const rounded = Math.round((Number.isFinite(value) ? value : 0) * 10) / 10;
  return rounded === 0 ? 0 : rounded;
}

function compareStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareEdge(
  a: { source: string; target: string; kind: string },
  b: { source: string; target: string; kind: string },
): number {
  return compareStr(a.source, b.source) || compareStr(a.target, b.target) || compareStr(a.kind, b.kind);
}
