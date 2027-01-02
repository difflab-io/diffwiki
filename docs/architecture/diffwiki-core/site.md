# `site.ts` & `browse.ts`: software architecture

## Overview

`browse.ts` walks directory-backed `<slug>/index.md`/`.mdx` trees while excluding all dot-prefixed directories (`.meta`, `.git`). `site.ts` builds the canonical `WikiInfo[]`, `WikiTree[]`, `PageData` (rendered article or directory listing), and `SiteConfig` payloads consumed identically by `apps/wiki` live API routes and `apps/wiki/bin/export.mjs`, plus ephemeral preview home seeding (`resolveProjectWiki`, `seedProjectHome`) and static-export wiki glob selection (`resolveWikiSelection`).

## Requirement

### Functional

- Walk article directories without reading flat `<slug>.md` fallbacks or descending into dot-prefixed folders.
- Respect `audience` (`public`, `private`, `system`) and `showSystem` filters consistently across navigation trees, folder listings, and `resolvePage()`.
- Resolve static-export wiki selection in deterministic precedence order (`--project` → `-w` → `--all` → cwd wiki → `defaultWiki`) with `--filter` and `--exclude` globs.

### Non-Functional

- Parity: live server and static export share one implementation in `site.ts` so page output never drifts.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  App["apps/wiki WikiService & bin/export.mjs"] --> Site["site.ts"]
  Graph["diffwiki-graph/server"] --> Browse["browse.ts"]
  Search["diffwiki-search"] --> Browse
  Articles["articles.ts"] --> Browse

  Site --> Browse
  Site --> Render["render.ts"]
  Site --> Git["@diffwiki/tsutils/server/gitx (fileTimestamps)"]
  Site --> Repo["repo.ts (wikiGitStatus)"]
  Site --> Config["config/ (readProjectConfig, readSiteConfig)"]
  Site --> Store["store/ (resolveTargetVersion)"]
  Site --> Wikis["wikis.ts"]
  Browse --> FM["frontmatter.ts"]
  Browse --> Wikis
```

### Interfaces and Contracts

```ts
import { buildNavTree, buildSiteConfig, buildWikis, resolvePage, resolveWikiSelection } from 'diffwiki-core';

const wikis = await buildWikis({ showSystem: false });
const nav = await buildNavTree({ showSystem: false });
const page = await resolvePage('eng', 'recipes/setup');
const site = await buildSiteConfig();
const selection = resolveWikiSelection({ wikis: ['eng'], filter: ['recipes/**'] });
```

#### `browse.ts`

```ts
function buildArticleTree(rootDir: string, opts?: { showSystem?: boolean }): Promise<ArticleNode[]>;
function listArticleTree(wiki: string, opts?: { showSystem?: boolean }): Promise<ArticleNode[]>;
function wikiMeta(entry: WikiEntry): Promise<{ title?: string; audience?: Audience }>;
function readArticle(wiki: string, slug: string): Promise<ArticleContent | null>;
```

#### `site.ts`

```ts
type PageData =
  | { kind: 'doc'; wiki: string; slug: string; title: string; tags: string[]; html: string; toc: TocItem[]; path: string; graph?: LocalGraph }
  | { kind: 'listing'; wiki: string; slug: string; title: string; entries: ListingEntry[]; path: string };

function toTreeNodes(nodes: ArticleNode[], wikiSlug: string): TreeNode[];
function buildWikis(opts?: { showSystem?: boolean; include?: ReadonlySet<string> }): Promise<WikiInfo[]>;
function buildNavTree(opts?: { showSystem?: boolean; include?: ReadonlySet<string> }): Promise<WikiTree[]>;
function resolvePage(wiki: string, slug: string, opts?: { localGraph?: LocalGraph }): Promise<PageData | null>;
function buildSiteConfig(): Promise<SiteConfig>;
function resolveProjectWiki(dir: string): Promise<WikiEntry | undefined>;
function seedProjectHome(dir: string): Promise<{ home: string; wiki: WikiEntry }>;
function resolveWikiSelection(opts: WikiSelection): WikiSelectionResult;
```

## Implementation

- `resolvePage()` accepts an optional pre-sliced `localGraph` (used by static export to avoid recomputing the graph per page, and omitted on initial live SSR so `apps/wiki` can hydrate `/api/doc/:wiki/:slug/graph` asynchronously).

## References

- [Core Overview](index.md)
- [`render.ts`](render.md)
- [Static Site Generation](../app/static-site-generation.md)
- Source: `libs/diffwiki-core/src/{site,browse}.ts`
