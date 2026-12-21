/**
 * diffwiki-graph -- public API.
 *
 * Exports both browser-safe graph projection/slicing helpers (`diffwiki-graph/client`)
 * and Node.js graph builders (`diffwiki-graph/server`). Browser bundles should import
 * `diffwiki-graph/client` directly to avoid pulling in `diffwiki-core`.
 *
 * @module
 */

// api -------------------------------------------------------------------------

export * from './client';
export {
  buildLinkGraph,
  buildPublishableGraph,
  clearServerLayoutCache,
  computeGraphLayout,
  computeGraphLayouts,
  invalidateLinkGraph,
} from './server';
export type { PublishableGraphOptions } from './server';
