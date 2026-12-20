import { listArticleTree, readArticle } from './browse';
import { ArticleNotFoundError } from './errors';
import { extractArticleLinks } from './render';
import type { ArticleNode, GraphEdge, GraphNode, LinkGraph, LocalGraph } from './types';
import { listWikis } from './wikis';

// api -------------------------------------------------------------------------

/** Clear the memoised whole-wiki graph (tests; live-reload invalidation). */
export function invalidateLinkGraph(): void {
  cached = undefined;
}

/**
 * Build the whole-wiki graph: one node per article (`<wiki>/<slug>`), one directed
 * edge per resolved internal link (self/dead/external dropped, duplicates collapsed),
 * plus tag hubs.
 */
export async function buildLinkGraph(): Promise<LinkGraph> {
  if (cached) return cached;
  const nodes: GraphNode[] = [];
  const rawEdges: GraphEdge[] = [];
  const rawTags: Array<{ source: string; tag: string }> = [];
  for (const e of await listWikis()) {
    try {
      await collectArticle(e.slug, '', e.title ?? e.slug, nodes, rawEdges, rawTags);
      await collectWiki(e.slug, await listArticleTree(e.slug), nodes, rawEdges, rawTags);
    } catch {
      /* skip wikis whose content dir is missing/unreadable */
    }
  }
  const nodeIds = new Set(nodes.map((n) => n.id));
  const seen = new Set<string>();
  const edges: GraphEdge[] = [];
  for (const edge of rawEdges) {
    if (edge.source === edge.target) continue;
    if (!nodeIds.has(edge.target)) continue;
    const key = `${edge.source} ${edge.target}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push(edge);
  }
  const tagSeen = new Set<string>();
  for (const { source, tag } of rawTags) {
    if (!nodeIds.has(source)) continue;
    const id = tagId(tag);
    if (!tagSeen.has(id)) {
      tagSeen.add(id);
      nodes.push({ id, kind: 'tag', wiki: '', slug: '', title: `#${tag}` });
    }
    const key = `${source} ${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push({ source, target: id, kind: 'tag' });
  }
  cached = { nodes, edges };
  return cached;
}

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
  const focus = byId.get(focusId);
  if (!focus) return { focus: focusId, nodes: [], edges: [] };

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
  const nodes = scoped.nodes.filter((n) => keep.has(n.id));
  const edges = scoped.edges.filter((e) => keep.has(e.source) && keep.has(e.target));
  return { focus: focusId, nodes, edges };
}

// helpers ---------------------------------------------------------------------

let cached: LinkGraph | undefined;

function tagId(tag: string): string {
  return `tag:${tag}`;
}

async function collectArticle(
  wiki: string,
  slug: string,
  fallbackTitle: string | undefined,
  outNodes: GraphNode[],
  outEdges: GraphEdge[],
  outTags: Array<{ source: string; tag: string }>,
): Promise<void> {
  let art;
  try {
    art = await readArticle(wiki, slug);
  } catch (err) {
    if (err instanceof ArticleNotFoundError) return;
    throw err;
  }
  const id = `${wiki}/${slug}`;
  outNodes.push({ id, kind: 'article', wiki, slug, title: art.title ?? fallbackTitle ?? slug });
  const links = await extractArticleLinks(art.body, { wiki, slug, isIndex: art.isIndex });
  for (const target of links) outEdges.push({ source: id, target, kind: 'link' });
  for (const tag of art.tags) outTags.push({ source: id, tag });
}

async function collectWiki(
  wiki: string,
  nodes: ArticleNode[],
  outNodes: GraphNode[],
  outEdges: GraphEdge[],
  outTags: Array<{ source: string; tag: string }>,
): Promise<void> {
  for (const n of nodes) {
    if (n.slug) await collectArticle(wiki, n.slug, n.title ?? n.name, outNodes, outEdges, outTags);
    if (n.children) await collectWiki(wiki, n.children, outNodes, outEdges, outTags);
  }
}
