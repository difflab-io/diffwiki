import type { GraphNode, LinkGraph } from './types';

// types -----------------------------------------------------------------------

/**
 * How the knowledge graph treats tags:
 * - `proximity` (default) -- only hyperlinks are drawn as edges; shared tags exert an
 *   invisible force so pages that share tags sit nearer, without adding visible lines.
 * - `hubs` -- tags become their own hub nodes; each page links to its tag hubs.
 */
export type GraphMode = 'proximity' | 'hubs';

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
  nodes: GraphNode[];
  edges: GraphViewEdge[];
}

// api -------------------------------------------------------------------------

export const DEFAULT_GRAPH_MODE: GraphMode = 'proximity';

/** Coerce an unknown stored/legacy value to a valid mode. */
export function toGraphMode(value: unknown): GraphMode {
  return value === 'hubs' ? 'hubs' : 'proximity';
}

/**
 * Project the base link graph (articles + tag hubs + link/tag edges) into the view
 * for `mode`. Pure -- switching modes never requires re-fetching.
 */
export function deriveGraphView(graph: LinkGraph, mode: GraphMode): GraphView {
  if (mode === 'hubs') {
    return { nodes: graph.nodes, edges: graph.edges.map((e) => ({ ...e, weight: 1, render: true })) };
  }

  const nodes = graph.nodes.filter((n) => n.kind === 'article');
  const ids = new Set(nodes.map((n) => n.id));
  const edges: GraphViewEdge[] = graph.edges
    .filter((e) => e.kind === 'link' && ids.has(e.source) && ids.has(e.target))
    .map((e) => ({ source: e.source, target: e.target, kind: 'link', weight: 1, render: true }));
  for (const { a, b, count } of sharedTagPairs(graph)) {
    edges.push({ source: a, target: b, kind: 'tag', weight: count, render: false });
  }
  return { nodes, edges };
}

// helpers ---------------------------------------------------------------------

function articlesByTag(graph: LinkGraph): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const e of graph.edges) {
    if (e.kind !== 'tag') continue;
    let members = map.get(e.target);
    if (!members) {
      members = new Set();
      map.set(e.target, members);
    }
    members.add(e.source);
  }
  return map;
}

function sharedTagPairs(graph: LinkGraph): Array<{ a: string; b: string; count: number }> {
  const counts = new Map<string, { a: string; b: string; count: number }>();
  for (const set of articlesByTag(graph).values()) {
    const members = [...set];
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        const [a, b] = members[i] < members[j] ? [members[i], members[j]] : [members[j], members[i]];
        const key = `${a} ${b}`;
        const entry = counts.get(key);
        if (entry) entry.count++;
        else counts.set(key, { a, b, count: 1 });
      }
    }
  }
  return [...counts.values()];
}
