import type { GraphNode, LinkGraph, LocalGraph } from './types';

// api -------------------------------------------------------------------------

/**
 * Slice the local neighbourhood of `focusId`: the focus, its direct link neighbours,
 * its tag hubs, and its co-tagged sibling articles. `include` prunes to the given
 * wiki slug set before slicing (tag hubs kept).
 */
export function localGraph(
  graph: LinkGraph,
  focusId: string,
  include?: ReadonlySet<string>,
  siblingCap = 12,
): LocalGraph {
  const scoped: LinkGraph = include
    ? {
        nodes: graph.nodes.filter((n) => n.kind === 'tag' || include.has(n.wiki)),
        edges: graph.edges,
      }
    : graph;
  const byId = new Map(scoped.nodes.map((n) => [n.id, n]));
  if (!byId.has(focusId)) return { focus: focusId, nodes: [], edges: [] };

  const keep = collectLocalKeepSet(scoped, byId, focusId, siblingCap);
  const nodes = scoped.nodes.filter((n) => keep.has(n.id));
  const edges = scoped.edges.filter((e) => keep.has(e.source) && keep.has(e.target));
  return { focus: focusId, nodes, edges };
}

// helpers ---------------------------------------------------------------------

function collectLocalKeepSet(
  scoped: LinkGraph,
  byId: Map<string, GraphNode>,
  focusId: string,
  siblingCap: number,
): Set<string> {
  const keep = new Set<string>([focusId]);
  for (const e of scoped.edges) {
    if (e.source === focusId && byId.has(e.target)) keep.add(e.target);
    if (e.target === focusId && byId.has(e.source)) keep.add(e.source);
  }
  const focusTagHubs = new Set([...keep].filter((id) => byId.get(id)?.kind === 'tag'));
  let siblings = 0;
  for (const e of scoped.edges) {
    if (siblings >= siblingCap) break;
    if (e.kind === 'tag' && focusTagHubs.has(e.target) && byId.has(e.source) && !keep.has(e.source)) {
      keep.add(e.source);
      siblings++;
    }
  }
  return keep;
}
