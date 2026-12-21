/**
 * diffwiki-graph/client -- browser-safe graph projection, slicing, and layout caching helpers.
 * Zero Node or `diffwiki-core` runtime imports.
 *
 * @module
 */

// api -------------------------------------------------------------------------

export {
  clearGraphLayoutCache,
  computeGraphRevision,
  getCachedGraphLayout,
  seedGraphLayoutCache,
  setCachedGraphLayout,
} from './cache';
export { localGraph } from './local';
export { DEFAULT_GRAPH_MODE, deriveGraphView, toGraphMode } from './view';
export type { GraphAnchor, GraphMode, GraphView, GraphViewEdge, GraphViewNode, ViewEdge } from './view';
export type { GraphEdge, GraphLayouts, GraphNode, GraphPoint, LinkGraph, LocalGraph } from './types';
