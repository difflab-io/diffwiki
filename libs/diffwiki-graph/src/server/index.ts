/**
 * diffwiki-graph/server -- Node.js knowledge graph builders backed by `diffwiki-core`.
 *
 * @module
 */

// api -------------------------------------------------------------------------

export { buildLinkGraph, buildPublishableGraph, invalidateLinkGraph } from './graph';
export type { PublishableGraphOptions } from './graph';
export { localGraph } from '../client/local';
export type { GraphEdge, GraphNode, LinkGraph, LocalGraph } from '../client/types';
