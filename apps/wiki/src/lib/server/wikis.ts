import {
  buildNavTree,
  buildWikis,
  InvalidTargetError,
  invalidateLinkGraph,
  LegacyMigrationRequiredError,
  openWikiByUrl,
  refreshWiki,
  showSystemEnabled,
  WikiAlreadyAddedError,
  WikiExistsError,
  WikiSourceNotFoundError,
  type WikiInfo,
} from 'diffwiki-core';

// types -----------------------------------------------------------------------

export interface OpenWikiHttpError {
  status: number;
  message: string;
  code?: string;
}

// api -------------------------------------------------------------------------

export async function getWikis(): Promise<WikiInfo[]> {
  return buildWikis({ showSystem: await showSystemEnabled() });
}

export async function getNavTree() {
  return buildNavTree({ showSystem: await showSystemEnabled() });
}

export function classifyOpenWikiError(err: unknown): OpenWikiHttpError {
  if (err instanceof InvalidTargetError) {
    return { status: 400, message: err.message, code: err.name };
  }
  if (err instanceof WikiSourceNotFoundError) {
    return { status: 422, message: err.message, code: err.name };
  }
  if (err instanceof LegacyMigrationRequiredError) {
    return { status: 409, message: err.message, code: 'LEGACY_MIGRATION_REQUIRED' };
  }
  if (err instanceof WikiAlreadyAddedError || err instanceof WikiExistsError) {
    return { status: 409, message: err.message, code: err.name };
  }
  return { status: 500, message: err instanceof Error ? err.message : String(err) };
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
