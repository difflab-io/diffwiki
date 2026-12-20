import type { getLinkGraph } from '../graph';
import type { readPage } from '../doc';
import type { getAppHealth } from '../health';
import type { getSearchModes, runSearch } from '../search';
import type { getSite } from '../site';
import type { subscribe } from '../watch';
import type { classifyOpenWikiError, getNavTree, getWikis, openRemoteWiki, refreshSingleWiki } from '../wikis';

// types -----------------------------------------------------------------------

export interface ApiEnv {
  Variables: Record<string, never>;
}

export interface ApiDeps {
  isStatic: () => boolean;
  getAppHealth: typeof getAppHealth;
  getWikis: typeof getWikis;
  getNavTree: typeof getNavTree;
  openRemoteWiki: typeof openRemoteWiki;
  classifyOpenWikiError: typeof classifyOpenWikiError;
  refreshSingleWiki: typeof refreshSingleWiki;
  readPage: typeof readPage;
  getLinkGraph: typeof getLinkGraph;
  runSearch: typeof runSearch;
  getSearchModes: typeof getSearchModes;
  getSite: typeof getSite;
  subscribeWatch: typeof subscribe;
  watchHeartbeatMs: number;
}
