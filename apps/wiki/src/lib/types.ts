import type {
  Audience,
  DocData,
  GraphEdge,
  GraphNode,
  HomeCard,
  LinkGraph,
  ListingEntry,
  LocalGraph,
  MetaRecordSnapshot,
  NodeMeta,
  PageData,
  PageMetaChange,
  PageRevisionSnapshot,
  PageRevisionSummary,
  PublishStatus,
  SiteConfig,
  SiteCopyright,
  SiteHome,
  TocItem,
  TreeNode,
  WikiInfo,
  WikiSource,
  WikiTree,
} from 'diffwiki-core';

export type {
  Audience,
  DocData,
  GraphEdge,
  GraphNode,
  HomeCard,
  LinkGraph,
  ListingEntry,
  LocalGraph,
  MetaRecordSnapshot,
  NodeMeta,
  PageData,
  PageMetaChange,
  PageRevisionSnapshot,
  PageRevisionSummary,
  PublishStatus,
  SiteConfig,
  SiteCopyright,
  SiteHome,
  TocItem,
  TreeNode,
  WikiInfo,
  WikiSource,
  WikiTree,
};

/** One ranked search result, already mapped to route-link params. */
export interface SearchResultItem {
  wiki: string;
  slug: string;
  title: string;
  snippet?: string;
  rawChunk?: string;
  cleanedChunk?: string;
  line?: number;
  snippetFromBody?: boolean;
  score?: number;
}

export interface HomeVersionStatus {
  state: 'fresh' | 'current' | 'migration-required' | 'too-new';
  detectedVersion: string | null;
  targetVersion: string;
  pendingMigrations: string[];
  legacySignals: string[];
}

export interface AppHealthResponse {
  ok: boolean;
  version: string;
  home: string;
  status: HomeVersionStatus;
}
