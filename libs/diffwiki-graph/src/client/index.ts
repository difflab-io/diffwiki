/**
 * diffwiki-graph/client -- browser-safe graph projection and slicing helpers.
 * Zero Node or `diffwiki-core` runtime imports.
 *
 * @module
 */

// api -------------------------------------------------------------------------

export { localGraph } from './local';
export { DEFAULT_GRAPH_MODE, deriveGraphView, toGraphMode } from './view';
export type { GraphMode, GraphView, GraphViewEdge, ViewEdge } from './view';
export type { GraphEdge, GraphNode, LinkGraph, LocalGraph } from './types';
