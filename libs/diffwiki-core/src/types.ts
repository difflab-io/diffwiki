import type { SearchExpansion } from './plugins/types';

// types -----------------------------------------------------------------------

export type { SearchExpansion };

/** Audience axis — who an article is for. Private is never published; system is diffwiki-internal (hidden unless `showSystem`). Missing/invalid -> 'public'. */
export type Audience = 'public' | 'private' | 'system';
/** Lifecycle axis — readiness. Draft is unpublished; deprecated is superseded. Missing/invalid -> 'published'. */
export type PublishStatus = 'draft' | 'published' | 'deprecated';

export type WikiSourceKind = 'local' | 'remote';
export type WikiForgeKind = 'github' | 'gitlab';

export interface WikiSource {
  kind: WikiSourceKind;
  remoteUrl?: string;
  forge?: WikiForgeKind;
  defaultBranch?: string;
}

export interface WikiEntry {
  /** Stable dedupe key combining git repoId (or absolute repoRoot fallback) and normalized subPath. */
  id: string;
  /** Unique URL-safe handle (no '.' characters). */
  slug: string;
  /** Optional display title from diffwiki.yaml or root index frontmatter. */
  title?: string;
  source: WikiSource;
  /** Absolute content directory (for example <repoRoot>/wiki or <repoRoot>/docs). */
  path: string;
  /** Absolute Git repository root. */
  repoRoot: string;
  /** Content directory relative to repoRoot ('.' for root, 'wiki', 'docs', etc.). */
  subPath: string;
  /** True when diffwiki owns the clone under ~/.diffwiki/wikis/<slug>/repo. */
  managed: boolean;
  /** Cached editability derived from local-only status or ForgeAdapter.canPush(). */
  writable: boolean;
  writableCheckedAt?: string;
  /** Marks a diffwiki-internal wiki (for example 'system' hides it unless `showSystem`). */
  audience?: Audience;
  createdAt: string;
}

export interface WikiRegistry {
  version: 2;
  wikis: WikiEntry[];
}

export interface MigrationResult {
  dryRun: boolean;
  personalRepoPath?: string;
  migratedWikis: WikiEntry[];
  copiedFiles: number;
  verifiedChecksums: number;
  preservedGitHistory: boolean;
  preservedRemote?: string;
  legacyPathsRetained: string[];
  warnings: string[];
}

export interface AssetBaseline {
  sha256: string;
  cliVersion?: string;
  updatedAt: string;
}

export interface AppliedMigration {
  id: string;
  fromVersion: string;
  toVersion: string;
  appliedAt: string;
}

export interface AssetRefreshResult {
  seeded: string[];
  updated: string[];
  unchanged: string[];
  keptCustom: string[];
  dirs: string[];
}

export interface Config {
  defaultWiki?: string;
  defaultSearch?: string;
  /** Editor command used by `diffwiki edit` (e.g. "code -w", "hx"). Falls back to $VISUAL/$EDITOR. */
  editor?: string;
  /** Reveal system-audience content in search, nav, and the UI (default: false). Stored as boolean or "true". */
  showSystem?: boolean;
  /** Resolved user branch slug (<username> in user/<username>) for per-wiki Git sync. */
  syncUser?: string;
  /** SemVer CLI version this ~/.diffwiki home is synced to (e.g. "0.22.0"). */
  version?: string;
  /** Append-only log of migration scripts already executed on this home. */
  appliedMigrations?: AppliedMigration[];
  /** Portable SHA-256 baselines keyed by "templates/<file>" or "skills/<skill>/<file>". */
  assetChecksums?: Record<string, AssetBaseline>;
}

export interface Article {
  title: string;
  tags: string[];
  /** Absolute path to the article file. */
  path: string;
  wiki: string;
}

/** A home-page card (VitePress-style): icon + title + subtitle linking into the site. */
export interface HomeCard {
  /** Icon name from the curated home-card icon set; unknown/missing -> no icon. */
  icon?: string;
  title: string;
  subtitle?: string;
  /** In-site path, e.g. "/diffwiki/getting-started". */
  link: string;
}

/** Home-page customization from `diffwiki.yaml` -> `site.home`. */
export interface SiteHome {
  /** Line shown under the wordmark on the home page. */
  tagline?: string;
  /** Cards rendered below the search bar. */
  cards?: HomeCard[];
}

/** Footer copyright notice from `diffwiki.yaml` -> `site.copyright`. Applies to the
 *  site/software; article CONTENT copyright stays with its respective authors. */
export interface SiteCopyright {
  /** The full notice text, e.g. "© 2026 Acme, Inc." */
  text: string;
  /** Optional URL — renders the notice as a link. */
  url?: string;
}

/** Site-level config from `diffwiki.yaml` -> `site`. The diffwiki logo + wordmark
 *  are fixed branding and deliberately not configurable. */
export interface SiteConfig {
  /** Project repository URL for the top-nav GitHub link. */
  repo?: string;
  /** Footer copyright notice; no default — the footer is empty when unset. */
  copyright?: SiteCopyright;
  home?: SiteHome;
}

/** Optional recall/search context from `diffwiki.yaml` -> `context`. */
export interface ProjectContext {
  /** Wiki slugs recall/search should filter to by default. */
  wikis: string[];
  /** Optional folder path prefixes inside those wikis. */
  paths?: string[];
}

/** Normalised repo-root `diffwiki.yaml` declaring one wiki root `path`. */
export interface ProjectConfig {
  title?: string;
  /** Single wiki content directory relative to `diffwiki.yaml` (default '.'). */
  path: string;
  site?: SiteConfig;
  context?: ProjectContext;
}

/** A node in a wiki's article tree. Branches have `children`; leaves have `slug`. */
export interface ArticleNode {
  /** Segment label — dir name for branches, filename-without-ext for leaves. */
  name: string;
  /** Display title — frontmatter `title` (leaf) or the folder's index title, else `name`. */
  title?: string;
  /**
   * Path within the wiki, without extension, e.g. "guide/setup". Set on
   * leaves (the article) and on branches (the folder, navigable to its index).
   */
  slug?: string;
  /** Audience, set only when 'private' or 'system' (omitted for 'public'). */
  audience?: Audience;
  /** Lifecycle status, set only when 'draft' (omitted for 'published'). */
  status?: PublishStatus;
  /** Frontmatter `order` — nav sort within a folder (ascending; unset sorts after). */
  order?: number;
  /** Branch only: nested nodes. */
  children?: ArticleNode[];
}

/** A resolved article's content, returned by `readArticle`. */
export interface ArticleContent {
  wiki: string;
  slug: string;
  title: string;
  tags: string[];
  /** Audience from frontmatter ('public' when absent). */
  audience: Audience;
  /** Lifecycle status from frontmatter ('published' when absent). */
  status: PublishStatus;
  /** Frontmatter-stripped body (md/mdx). */
  body: string;
  /** Absolute path to the file on disk. */
  path: string;
  /**
   * True when the resolved file is a folder-index page (`<slug>/index.md` or
   * `<slug>/README.md`) rather than a leaf `<slug>.md`.
   */
  isIndex: boolean;
}

export type PluginKind = 'search';

export interface QueryOptions {
  engine?: string;
  /** Limit to a single wiki slug, or a set of slugs. Empty/undefined = all. */
  wiki?: string | string[];
  /** Optional path prefix within matched wikis (for example "typescript" or "api-docs"). */
  prefix?: string;
  type?: string;
  limit?: number;
  /** Reveal system-audience content (default: config `showSystem`, else false). */
  showSystem?: boolean;
  /** Pre-expanded query variants (from a smarter upstream LLM). */
  expansions?: SearchExpansion[];
}

export interface QueryHit {
  wiki: string;
  path: string;
  title: string;
  tags: string[];
  snippet?: string;
  score?: number;
  docid?: string;
  /** Verbatim engine chunk (unsanitized) for the search UI's inspection popover. */
  rawChunk?: string;
  /** The chunk cleaned to plain text, untruncated (full form for the popover). */
  cleanedChunk?: string;
  /** Absolute source line the chunk starts at, when the engine reports it. */
  line?: number;
  /** True when `snippet` is a body-preview fallback rather than the cleaned chunk. */
  snippetFromBody?: boolean;
}

export type DiagnosticLevel = 'ok' | 'warn' | 'error';

export interface Diagnostic {
  level: DiagnosticLevel;
  message: string;
}

export interface PluginRecord {
  name: string;
  kind: PluginKind;
  command: string[];
  version?: string;
  /** Capabilities cached at install/register time via the `describe` op. */
  capabilities?: PluginCapabilities;
  enabled: boolean;
  managed?: boolean;
}

export interface PluginRegistryFile {
  version: number;
  plugins: PluginRecord[];
}

/** Capabilities a plugin advertises via the `describe` op, cached in the registry. */
export interface PluginCapabilities {
  /** Search types the plugin supports (e.g. `['keyword', 'semantic', 'hybrid']`). */
  searchTypes: string[];
  /** Whether the plugin supports filtering results by wiki. */
  wikiFilter: boolean;
  /** Whether the plugin handles lifecycle events (article/wiki mutations). */
  events: boolean;
}

export interface PluginReadiness {
  toolInstalled: boolean;
  modelsPresent: boolean;
  indexBuilt: boolean;
  docsIndexed: number;
  embeddingsPending: number;
  firstSearchCost: 'instant' | 'model-load' | 'model-download';
}

export interface PluginHealth {
  ready: boolean;
  readiness?: PluginReadiness;
  diagnostics: Diagnostic[];
}

export interface SearchMode {
  plugin: string;
  type: string;
  label: string;
}

export type PluginEvent = 'wiki-added' | 'wiki-removed' | 'article-created' | 'article-updated' | 'article-removed';

/**
 * Host-side facade for a search plugin. Each method is backed by a one-shot
 * subprocess invocation — there is no persistent process and no `close()`.
 */
export interface SearchProvider {
  name: string;
  capabilities: PluginCapabilities;
  handleSearch(term: string, wikis: WikiEntry[], opts?: QueryOptions): Promise<QueryHit[]>;
  reindex(wikis: WikiEntry[], opts?: { embed?: boolean }): Promise<number>;
  emitEvent(event: PluginEvent, wiki: string, relPath: string | undefined, wikis: WikiEntry[]): Promise<void>;
  health(wikis: WikiEntry[]): Promise<PluginHealth>;
}

// ── Site view types (consumed by the wiki app + static exporter) ─────────────

export interface NodeMeta {
  branch?: string;
  behind?: number;
  writable?: boolean;
}

export interface TreeNode {
  name: string;
  title?: string;
  path?: string;
  /** Audience; present only when 'private' (drives the sidebar lock). */
  audience?: Audience;
  /** Lifecycle status; present only when 'draft' (drives the sidebar DRAFT tag). */
  status?: PublishStatus;
  children?: TreeNode[];
  /** Set only on top-level wiki rows: git branch/behind/writable badge data. */
  meta?: NodeMeta;
}

export interface WikiInfo {
  slug: string;
  title?: string;
  path: string;
  repoRoot: string;
  subPath: string;
  source: WikiSource;
  managed: boolean;
  writable: boolean;
  writableCheckedAt?: string;
  branch?: string;
  behind?: number;
  /** Audience from the wiki's root index page or entry; present only when 'private' or 'system'. */
  audience?: Audience;
  /** Lifecycle status from the wiki's root index page; present only when 'draft'. */
  status?: PublishStatus;
}

export interface WikiTree {
  wiki: WikiInfo;
  nodes: TreeNode[];
}

export interface TocItem {
  slug: string;
  text: string;
  depth: number;
}

export interface DocData {
  wiki: string;
  slug: string;
  title: string;
  tags: string[];
  /** Audience; present only when 'private'. */
  audience?: Audience;
  /** Lifecycle status; present only when 'draft'. */
  status?: PublishStatus;
  html: string;
  toc: TocItem[];
  path: string;
  /** ISO-8601 creation date, sourced from git history / filesystem (not frontmatter). */
  created?: string;
  /** ISO-8601 last-update date, sourced from git history / filesystem (not frontmatter). */
  updated?: string;
  /** Local knowledge-graph neighbourhood for this page (this node + its direct links). */
  graph: LocalGraph;
}

export interface ListingEntry {
  name: string;
  title: string;
  path: string;
  isDir: boolean;
}

export type PageData =
  ({ kind: 'doc' } & DocData) | { kind: 'listing'; wiki: string; slug: string; title: string; entries: ListingEntry[] };

// ── Knowledge graph view types (consumed by the wiki app + static exporter) ───

export interface GraphNode {
  id: string;
  kind: 'article' | 'tag';
  wiki: string;
  slug: string;
  title: string;
}

export interface GraphEdge {
  source: string;
  target: string;
  kind: 'link' | 'tag';
}

export interface LinkGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface LocalGraph {
  focus: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
}

// api -------------------------------------------------------------------------

export const NATIVE_ENGINE = 'native';
