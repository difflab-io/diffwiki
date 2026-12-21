import { computeGraphRevision, getCachedGraphLayout, setCachedGraphLayout } from './cache';
import type { GraphNode, GraphPoint, LinkGraph } from './types';

// types -----------------------------------------------------------------------

/**
 * How the knowledge graph treats tags:
 * - `proximity` (default) -- only hyperlinks are drawn as edges; shared tags exert an
 *   invisible O(E) bipartite anchor force so pages that share tags sit nearer, without
 *   adding visible lines or O(k^2) pairwise springs.
 * - `hubs` -- tags become their own hub nodes; each page links to its tag hubs.
 */
export type GraphMode = 'proximity' | 'hubs';

export interface GraphViewNode extends GraphNode {
  x?: number;
  y?: number;
}

export interface GraphAnchor {
  id: string;
  x?: number;
  y?: number;
}

export interface GraphViewEdge {
  source: string;
  target: string;
  kind: 'link' | 'tag';
  /** Relative strength: higher means shorter rest distance and stronger pull. */
  weight: number;
  /** Draw the edge? `false` means force-only (layout pull without a visible line). */
  render: boolean;
}

export type ViewEdge = GraphViewEdge;

export interface GraphView {
  nodes: GraphViewNode[];
  anchors: GraphAnchor[];
  edges: GraphViewEdge[];
  /** True when every visible node carries finite settled (x, y) coordinates. */
  settled: boolean;
}

// api -------------------------------------------------------------------------

export const DEFAULT_GRAPH_MODE: GraphMode = 'proximity';

/** Coerce an unknown stored/legacy value to a valid mode. */
export function toGraphMode(value: unknown): GraphMode {
  return value === 'hubs' ? 'hubs' : 'proximity';
}

/**
 * Project the base link graph (articles + tag hubs + link/tag edges) into the view
 * for `mode`. Pure -- switching modes never requires re-fetching. Hydrates node
 * coordinates from precomputed `graph.layouts` or the client layout cache when present.
 */
export function deriveGraphView(graph: LinkGraph, mode: GraphMode): GraphView {
  const revision = graph.revision ?? (graph.nodes.length > 0 ? computeGraphRevision(graph) : undefined);
  const points = resolvePoints(graph, mode, revision);

  if (mode === 'hubs') {
    const nodes = hydrateNodes(graph.nodes, points);
    const edges = graph.edges.map((e) => ({ ...e, weight: 1, render: true }));
    return { nodes, anchors: [], edges, settled: allSettled(nodes) };
  }

  const articleNodes = graph.nodes.filter((n) => n.kind === 'article');
  const nodes = hydrateNodes(articleNodes, points);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edges: GraphViewEdge[] = graph.edges
    .filter((e) => e.kind === 'link' && byId.has(e.source) && byId.has(e.target))
    .map((e) => ({ source: e.source, target: e.target, kind: 'link', weight: 1, render: true }));

  const anchors: GraphAnchor[] = [];
  for (const [tagId, members] of articlesByTag(graph, byId)) {
    if (members.size < 2) continue;
    const weight = 1 / Math.sqrt(members.size);
    anchors.push(buildAnchor(tagId, members, byId));
    for (const articleId of members) {
      edges.push({ source: articleId, target: tagId, kind: 'tag', weight, render: false });
    }
  }

  return { nodes, anchors, edges, settled: allSettled(nodes) };
}

// helpers ---------------------------------------------------------------------

function resolvePoints(
  graph: LinkGraph,
  mode: GraphMode,
  revision: string | undefined,
): Record<string, GraphPoint> | undefined {
  const precomputed = graph.layouts?.[mode];
  if (precomputed) {
    if (revision) setCachedGraphLayout(revision, mode, precomputed);
    return precomputed;
  }
  return revision ? getCachedGraphLayout(revision, mode) : undefined;
}

function hydrateNodes(nodes: GraphNode[], points: Record<string, GraphPoint> | undefined): GraphViewNode[] {
  if (!points) return nodes.map((n) => ({ ...n }));
  return nodes.map((n) => {
    const pt = points[n.id];
    if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
      return { ...n, x: pt.x, y: pt.y };
    }
    return { ...n };
  });
}

function allSettled(nodes: GraphViewNode[]): boolean {
  return nodes.every(
    (n) => typeof n.x === 'number' && Number.isFinite(n.x) && typeof n.y === 'number' && Number.isFinite(n.y),
  );
}

function articlesByTag(graph: LinkGraph, validArticles: Map<string, GraphViewNode>): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const e of graph.edges) {
    if (e.kind !== 'tag' || !validArticles.has(e.source)) continue;
    let members = map.get(e.target);
    if (!members) {
      members = new Set();
      map.set(e.target, members);
    }
    members.add(e.source);
  }
  return map;
}

function buildAnchor(tagId: string, members: Set<string>, byId: Map<string, GraphViewNode>): GraphAnchor {
  let sx = 0;
  let sy = 0;
  let count = 0;
  for (const id of members) {
    const node = byId.get(id);
    if (node && typeof node.x === 'number' && typeof node.y === 'number') {
      sx += node.x;
      sy += node.y;
      count += 1;
    }
  }
  return count > 0 ? { id: tagId, x: sx / count, y: sy / count } : { id: tagId };
}
