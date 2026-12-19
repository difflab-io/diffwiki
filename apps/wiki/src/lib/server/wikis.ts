import {
  buildNavTree,
  buildWikis,
  invalidateLinkGraph,
  openWikiByUrl,
  refreshWiki,
  showSystemEnabled,
  type WikiInfo,
} from 'diffwiki-core';

// api -------------------------------------------------------------------------

export async function getWikis(): Promise<WikiInfo[]> {
  return buildWikis({ showSystem: await showSystemEnabled() });
}

export async function getNavTree() {
  return buildNavTree({ showSystem: await showSystemEnabled() });
}

export async function openRemoteWiki(url: string, subPath?: string): Promise<{ wiki: WikiInfo; created: boolean }> {
  const { wiki, created } = await openWikiByUrl({ url, subPath });
  if (created) invalidateLinkGraph();
  const infos = await getWikis();
  const info = infos.find((w) => w.slug === wiki.slug) ?? {
    slug: wiki.slug,
    title: wiki.title,
    path: wiki.path,
    repoRoot: wiki.repoRoot,
    subPath: wiki.subPath,
    source: wiki.source,
    managed: wiki.managed,
    writable: wiki.writable,
    writableCheckedAt: wiki.writableCheckedAt,
    audience: wiki.audience,
  };
  return { wiki: info, created };
}

export async function refreshSingleWiki(slug: string): Promise<WikiInfo> {
  await refreshWiki(slug);
  invalidateLinkGraph();
  const infos = await getWikis();
  const found = infos.find((w) => w.slug === slug);
  if (!found) throw new Error(`wiki "${slug}" not found after refresh`);
  return found;
}
