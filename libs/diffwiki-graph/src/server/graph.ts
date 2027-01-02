import {
  ArticleNotFoundError,
  extractArticleLinks,
  listArticleTree,
  listWikis,
  readArticle,
  wikiMeta,
  type ArticleNode,
  type Audience,
  type PublishStatus,
} from 'diffwiki-core';
import { computeGraphRevision } from '../client/cache';
import type { GraphEdge, GraphNode, LinkGraph } from '../client/types';
import { clearServerLayoutCache, computeGraphLayouts } from './layout';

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

/** Clear the memoised whole-wiki graph and server layout cache (tests; live-reload invalidation). */
export function invalidateLinkGraph(): void {
  cached = undefined;
  inFlight = undefined;
  clearServerLayoutCache();
}

/**
 * Build the whole-wiki graph: one node per article (`<wiki>/<slug>`), one directed
 * edge per resolved internal link (self/dead/external dropped, duplicates collapsed),
 * plus tag hubs.
 */
export async function buildLinkGraph(): Promise<LinkGraph> {
  if (cached) return cached;
  inFlight ??= computeGraph({ staticMode: false, showSystem: true })
    .then((graph) => {
      cached = graph;
      return graph;
    })
    .finally(() => {
      inFlight = undefined;
    });
  return inFlight;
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

// helpers ---------------------------------------------------------------------

let cached: LinkGraph | undefined;
let inFlight: Promise<LinkGraph> | undefined;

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

  const revision = computeGraphRevision({ nodes, edges });
  const layouts = computeGraphLayouts({ nodes, edges, revision });
  return { nodes, edges, revision, layouts };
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
