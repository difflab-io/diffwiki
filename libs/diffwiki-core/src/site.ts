import { listArticleTree, readArticle, wikiMeta } from './browse';
import { ArticleNotFoundError, WikiNotFoundError } from './errors';
import { fileTimestamps } from './git';
import { buildLinkGraph, buildPublishableGraph, localGraph } from './graph';
import { readSiteConfig } from './project';
import { renderArticle } from './render';
import { wikiGitStatus } from './repo';
import type {
  ArticleNode,
  LinkGraph,
  ListingEntry,
  PageData,
  SiteConfig,
  TreeNode,
  WikiEntry,
  WikiInfo,
  WikiTree,
} from './types';
import { listWikis } from './wikis';

// api -------------------------------------------------------------------------

/** Map core article nodes to UI nav nodes, assigning each its route path. */
export function toTreeNodes(wiki: string, nodes: ArticleNode[], showSystem = false): TreeNode[] {
  const visible = nodes.filter((n) => {
    if (!showSystem && n.audience === 'system') return false;
    if (isStatic() && (n.audience === 'private' || n.status === 'draft')) return false;
    return true;
  });
  return visible.map((n) =>
    n.children
      ? {
          name: n.name,
          title: n.title ?? n.name,
          path: n.slug ? `/${wiki}/${n.slug}` : undefined,
          ...(n.audience ? { audience: n.audience } : {}),
          ...(n.status ? { status: n.status } : {}),
          children: toTreeNodes(wiki, n.children, showSystem),
        }
      : {
          name: n.name,
          title: n.title ?? n.name,
          path: `/${wiki}/${n.slug}`,
          ...(n.audience ? { audience: n.audience } : {}),
          ...(n.status ? { status: n.status } : {}),
        },
  );
}

export async function buildWikis(opts?: { showSystem?: boolean }): Promise<WikiInfo[]> {
  const showSystem = opts?.showSystem ?? false;
  const entries = await listWikis();
  const infos = await Promise.all(entries.map((e) => toWikiInfo(e)));
  const visible = showSystem ? infos : infos.filter((w) => w.audience !== 'system');
  return isStatic() ? visible.filter((w) => w.audience !== 'private' && w.status !== 'draft') : visible;
}

export async function buildNavTree(opts?: { showSystem?: boolean }): Promise<WikiTree[]> {
  const showSystem = opts?.showSystem ?? false;
  const entries = await listWikis();
  const trees = await Promise.all(
    entries.map(async (e): Promise<WikiTree> => ({
      wiki: await toWikiInfo(e),
      nodes: toTreeNodes(e.slug, await listArticleTree(e.slug), showSystem),
    })),
  );
  const visible = showSystem ? trees : trees.filter((t) => t.wiki.audience !== 'system');
  return isStatic() ? visible.filter((t) => t.wiki.audience !== 'private' && t.wiki.status !== 'draft') : visible;
}

/**
 * Resolve a route to a rendered doc or a generated directory listing (or null).
 */
export async function resolvePage(
  wiki: string,
  slug: string,
  opts?: { include?: ReadonlySet<string>; graph?: LinkGraph },
): Promise<PageData | null> {
  try {
    const art = await readArticle(wiki, slug);
    const { html, toc } = await renderArticle(art.body, {
      wiki: art.wiki,
      slug: art.slug,
      isIndex: art.isIndex,
    });
    const { created, updated } = await fileTimestamps(art.path);
    const fullGraph =
      opts?.graph ??
      (isStatic() ? await buildPublishableGraph({ include: opts?.include, staticMode: true }) : await buildLinkGraph());
    const graph = localGraph(fullGraph, `${art.wiki}/${art.slug}`, opts?.include);
    return {
      kind: 'doc',
      wiki: art.wiki,
      slug: art.slug,
      title: art.title,
      tags: art.tags,
      ...(art.audience === 'private' ? { audience: art.audience } : {}),
      ...(art.status === 'draft' ? { status: art.status } : {}),
      html,
      toc,
      path: `/${art.wiki}${art.slug ? `/${art.slug}` : ''}`,
      created,
      updated,
      graph,
    };
  } catch (err) {
    if (err instanceof WikiNotFoundError) return null;
    if (!(err instanceof ArticleNotFoundError)) throw err;
    let nodes: ArticleNode[];
    try {
      nodes = await listArticleTree(wiki);
    } catch (e) {
      if (e instanceof WikiNotFoundError) return null;
      throw e;
    }
    const folder = slug ? findNode(nodes, slug) : { title: undefined, children: nodes };
    if (!folder?.children) return null;
    const entries: ListingEntry[] = folder.children.map((n) => ({
      name: n.name,
      title: n.title ?? n.name,
      path: `/${wiki}/${n.slug ?? n.name}`,
      isDir: Array.isArray(n.children),
    }));
    return {
      kind: 'listing',
      wiki,
      slug,
      title: folder.title ?? (slug ? (slug.split('/').pop() ?? slug) : wiki),
      entries,
    };
  }
}

export async function buildSiteConfig(): Promise<SiteConfig> {
  const dir = process.env.DIFFWIKI_PROJECT_DIR;
  if (!dir) return {};
  try {
    return await readSiteConfig(dir);
  } catch {
    return {};
  }
}

// helpers ---------------------------------------------------------------------

const isStatic = (): boolean => process.env.DIFFWIKI_STATIC === '1';

async function gitInfo(e: WikiEntry): Promise<{ branch?: string; behind?: number }> {
  if (isStatic()) return {};
  const s = await wikiGitStatus(e);
  return s ? { branch: s.branch, behind: s.hasUpstream ? s.behind : undefined } : {};
}

async function toWikiInfo(e: WikiEntry): Promise<WikiInfo> {
  const meta = await wikiMeta(e.path);
  const audience = meta.audience ?? e.audience;
  const title = meta.title ?? e.title;
  return {
    slug: e.slug,
    ...(title ? { title } : {}),
    path: e.path,
    repoRoot: e.repoRoot,
    subPath: e.subPath,
    source: e.source,
    managed: e.managed,
    writable: e.writable,
    ...(e.writableCheckedAt ? { writableCheckedAt: e.writableCheckedAt } : {}),
    ...(await gitInfo(e)),
    ...(audience ? { audience } : {}),
    ...(meta.status ? { status: meta.status } : {}),
  };
}

function findNode(nodes: ArticleNode[], slug: string): ArticleNode | undefined {
  for (const n of nodes) {
    if (n.slug === slug) return n;
    if (n.children) {
      const found = findNode(n.children, slug);
      if (found) return found;
    }
  }
  return undefined;
}
