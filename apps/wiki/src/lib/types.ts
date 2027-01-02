import type {
  Audience,
  DiscardResult,
  DocData,
  DraftBranchInfo,
  DraftListResult,
  DraftSelector,
  GraphEdge,
  GraphNode,
  HomeCard,
  LearningPrInfo,
  LinkGraph,
  ListingEntry,
  LocalGraph,
  MetaRecordSnapshot,
  NodeMeta,
  OverlapInfo,
  PageData,
  PageMetaChange,
  PageMetaRecordsResult,
  PageRevisionSnapshot,
  PageRevisionSummary,
  PublishPageResult,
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

// types -----------------------------------------------------------------------

export type {
  Audience,
  DiscardResult,
  DocData,
  DraftBranchInfo,
  DraftListResult,
  DraftSelector,
  GraphEdge,
  GraphNode,
  HomeCard,
  LearningPrInfo,
  LinkGraph,
  ListingEntry,
  LocalGraph,
  MetaRecordSnapshot,
  NodeMeta,
  OverlapInfo,
  PageData,
  PageMetaChange,
  PageMetaRecordsResult,
  PageRevisionSnapshot,
  PageRevisionSummary,
  PublishPageResult,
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

export interface DraftPageSnapshot {
  page: PageData;
  rawMarkdown: string;
  body: string;
  title: string;
  tags: string[];
  audience: Audience;
  status: PublishStatus;
  format: 'md' | 'mdx';
  branch: string;
  scope: 'personal' | 'learning' | 'branch';
  prNumber?: number;
  baseSha?: string;
}

export interface SaveDraftResponse {
  branch: string;
  scope: 'personal' | 'learning' | 'branch';
  prNumber?: number;
  prUrl?: string;
  commitSha?: string;
  baseSha?: string;
  doc: PageData | null;
  rawMarkdown: string;
  body: string;
  title: string;
  tags: string[];
  audience: Audience;
  status: PublishStatus;
  format: 'md' | 'mdx';
}
