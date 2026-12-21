import type { GraphLayouts, GraphPoint, LinkGraph } from './types';
import type { GraphMode } from './view';

// types -----------------------------------------------------------------------

type LayoutCacheKey = `${string}:${GraphMode}`;

// api -------------------------------------------------------------------------

/**
 * Compute a deterministic, order-independent content revision hash for a graph.
 * Pure and isomorphic (zero Node crypto imports) so server and client produce
 * identical cache keys.
 */
export function computeGraphRevision(graph: Pick<LinkGraph, 'nodes' | 'edges'>): string {
  const nodeTokens = graph.nodes.map((n) => `${n.kind}:${n.id}`).sort();
  const edgeTokens = graph.edges.map((e) => `${e.kind}:${e.source}->${e.target}`).sort();
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const feed = (token: string) => {
    for (let i = 0; i < token.length; i++) {
      const code = token.charCodeAt(i);
      h1 ^= code;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= code;
      h2 = Math.imul(h2, 0x85ebca6b);
    }
    h1 ^= 0xff;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= 0x55;
    h2 = Math.imul(h2, 0x85ebca6b);
  };
  feed('layout-v1');
  feed(`n:${nodeTokens.length}`);
  for (const t of nodeTokens) feed(t);
  feed(`e:${edgeTokens.length}`);
  for (const t of edgeTokens) feed(t);
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/** Look up cached settled node coordinates for `(revision, mode)` in the client LRU cache. */
export function getCachedGraphLayout(revision: string, mode: GraphMode): Record<string, GraphPoint> | undefined {
  const key: LayoutCacheKey = `${revision}:${mode}`;
  const hit = layoutCache.get(key);
  if (!hit) return undefined;
  layoutCache.delete(key);
  layoutCache.set(key, hit);
  return hit;
}

/** Store settled node coordinates for `(revision, mode)` in the bounded client LRU cache. */
export function setCachedGraphLayout(revision: string, mode: GraphMode, points: Record<string, GraphPoint>): void {
  const key: LayoutCacheKey = `${revision}:${mode}`;
  if (layoutCache.has(key)) layoutCache.delete(key);
  layoutCache.set(key, points);
  if (layoutCache.size > MAX_CACHE_ENTRIES) {
    const oldest = layoutCache.keys().next().value;
    if (oldest !== undefined) layoutCache.delete(oldest);
  }
}

/** Seed both modes from a precomputed `GraphLayouts` payload into the client cache. */
export function seedGraphLayoutCache(revision: string, layouts: GraphLayouts): void {
  setCachedGraphLayout(revision, 'proximity', layouts.proximity);
  setCachedGraphLayout(revision, 'hubs', layouts.hubs);
}

/** Clear all client-cached graph layouts (tests or live-reload invalidation). */
export function clearGraphLayoutCache(): void {
  layoutCache.clear();
}

// helpers ---------------------------------------------------------------------

const MAX_CACHE_ENTRIES = 64;
const layoutCache = new Map<LayoutCacheKey, Record<string, GraphPoint>>();
