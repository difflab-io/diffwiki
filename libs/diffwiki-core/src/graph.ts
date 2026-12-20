import { listArticleTree, readArticle, wikiMeta } from './browse';
import { ArticleNotFoundError } from './errors';
import { extractArticleLinks } from './render';
import type { ArticleNode, Audience, GraphEdge, GraphNode, LinkGraph, LocalGraph, PublishStatus } from './types';
import { listWikis } from './wikis';

// types -----------------------------------------------------------------------

export interface PublishableGraphOptions {
  /** Limit the graph to these wiki slugs when provided. */
  include?: ReadonlySet<string>;
  /** Exclude private/draft wikis and articles (default: `process.env.DIFFWIKI_STATIC === '1'`). */
  staticMode?: boolean;
  /** Include `audience: system` wikis and articles (default: `false`). */
  showSystem?: boolean;
}

interface FilterRules {
  include?: ReadonlySet<string>;
  staticMode: boolean;
  showSystem: boolean;
}

interface RawGraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
  tags: Array<{ source: string; tag: string }>;
}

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
  cached = await computeGraph({ staticMode: false, showSystem: true });
  return cached;
}

/**
 * Build a precomputed, publishable knowledge graph filtered by wiki selection,
 * `audience`, and `status`. Drops edges pointing to excluded articles and tag
 * hubs with no surviving article edges.
 */
export async function buildPublishableGraph(opts: PublishableGraphOptions = {}): Promise<LinkGraph> {
  return computeGraph({
    include: opts.include,
    staticMode: opts.staticMode ?? process.env.DIFFWIKI_STATIC === '1',
    showSystem: opts.showSystem ?? false,
  });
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
  if (!byId.has(focusId)) return { focus: focusId, nodes: [], edges: [] };

  const keep = collectLocalKeepSet(scoped, byId, focusId, siblingCap);
  const nodes = scoped.nodes.filter((n) => keep.has(n.id));
  const edges = scoped.edges.filter((e) => keep.has(e.source) && keep.has(e.target));
  return { focus: focusId, nodes, edges };
}

// helpers ---------------------------------------------------------------------

let cached: LinkGraph | undefined;

function tagId(tag: string): string {
  return `tag:${tag}`;
}

function isHiddenMeta(meta: { audience?: Audience; status?: PublishStatus }, rules: FilterRules): boolean {
  if (!rules.showSystem && meta.audience === 'system') return true;
  if (rules.staticMode && (meta.audience === 'private' || meta.status === 'draft')) return true;
  return false;
}

async function computeGraph(rules: FilterRules): Promise<LinkGraph> {
  const raw: RawGraphData = { nodes: [], edges: [], tags: [] };
  const allWikis = await listWikis();
  const wikis = rules.include ? allWikis.filter((w) => rules.include?.has(w.slug)) : allWikis;

  for (const entry of wikis) {
    if (!rules.showSystem && entry.audience === 'system') continue;
    try {
      if (rules.staticMode) {
        const meta = await wikiMeta(entry.path);
        if (isHiddenMeta(meta, rules)) continue;
      }
      await collectArticle(entry.slug, '', entry.title ?? entry.slug, rules, raw);
      await collectWiki(entry.slug, await listArticleTree(entry.slug), rules, raw);
    } catch {
      /* skip wikis whose content dir is missing/unreadable */
    }
  }

  return assembleGraph(raw);
}

function assembleGraph(raw: RawGraphData): LinkGraph {
  const nodes = [...raw.nodes];
  const nodeIds = new Set(nodes.map((n) => n.id));
  const seen = new Set<string>();
  const edges: GraphEdge[] = [];

  for (const edge of raw.edges) {
    if (edge.source === edge.target || !nodeIds.has(edge.source) || !nodeIds.has(edge.target)) continue;
    const key = `${edge.source} ${edge.target}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push(edge);
  }

  const tagSeen = new Set<string>();
  for (const { source, tag } of raw.tags) {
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

  return { nodes, edges };
}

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

async function collectArticle(
  wiki: string,
  slug: string,
  fallbackTitle: string | undefined,
  rules: FilterRules,
  raw: RawGraphData,
): Promise<void> {
  let art;
  try {
    art = await readArticle(wiki, slug);
  } catch (err) {
    if (err instanceof ArticleNotFoundError) return;
    throw err;
  }
  if (isHiddenMeta(art, rules)) return;
  const id = `${wiki}/${slug}`;
  raw.nodes.push({ id, kind: 'article', wiki, slug, title: art.title ?? fallbackTitle ?? slug });
  const links = await extractArticleLinks(art.body, { wiki, slug, isIndex: art.isIndex });
  for (const target of links) raw.edges.push({ source: id, target, kind: 'link' });
  for (const tag of art.tags) raw.tags.push({ source: id, tag });
}

async function collectWiki(wiki: string, nodes: ArticleNode[], rules: FilterRules, raw: RawGraphData): Promise<void> {
  for (const n of nodes) {
    if (isHiddenMeta(n, rules)) continue;
    if (n.slug) await collectArticle(wiki, n.slug, n.title ?? n.name, rules, raw);
    if (n.children) await collectWiki(wiki, n.children, rules, raw);
  }
}
