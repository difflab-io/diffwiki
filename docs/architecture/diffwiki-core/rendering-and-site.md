# `diffwiki-core` — Rendering, Browsing, Site Builders & Linting: software architecture

## Overview

This subsystem turns directory-backed Markdown/MDX files into rendered HTML, navigation trees, `PageData` payloads, static-export selections, lint findings, and editor targets. Both the live `apps/wiki` server and the static-site export pipeline consume the exact same builders (`site.ts`) so rendered output never drifts between live and static modes.

## Requirement

### Functional

- Parse and patch YAML frontmatter cleanly while preserving unknown metadata keys and raw Markdown body formatting.
- Render Markdown articles and `.meta/records/*.md` files with eval-free Shiki syntax highlighting (`data-lang` preserved), Mermaid code blocks, heading anchor slugs, and extracted TOC arrays.
- Resolve relative links consistently across articles and provenance records: resolve `.meta/records/*.md` relative paths from `<slug>/.meta/records/`, rewrite `../artifacts/<file>` URLs to the meta artifact API endpoint (preserving revision/draft query strings), and neutralize unroutable `.meta/` links into non-clickable `<code class="meta-unlinked-ref">` pills.
- Build wiki lists, nested navigation trees, folder listings, and article page payloads while excluding `.meta/` directories and respecting `audience` (`public`, `private`, `system`) and `showSystem` filters.
- Resolve static-export wiki selection precedence (`--project` → `-w` → `--all` → cwd wiki → `defaultWiki`) with glob `--filter` and `--exclude`.
- Lint articles against frontmatter, heading, link, and token-budget rules.

### Non-Functional

- CSP safety: produce static Shiki HTML on the server with zero runtime `eval` or inline script execution.
- Parity: share one `extractArticleLinks()` and `renderArticle()` implementation across article rendering, `diffwiki-graph/server` edge extraction, and `publishPage()` broken-link checks.
- Exclusion: skip every dot-prefixed directory (`.meta`, `.git`, etc.) across tree building, linting, and page resolution.

## Design

### Components and Responsibilities

```mermaid
flowchart TD
  Site["site.ts<br/>buildWikis, buildNavTree, resolvePage, buildSiteConfig, toTreeNodes"] --> Browse["browse.ts<br/>buildArticleTree, listArticleTree, readArticle, wikiMeta"]
  Site --> Render["render.ts<br/>renderArticle, extractArticleLinks"]
  Site --> Git["git.ts<br/>fileTimestamps"]
  Site --> Repo["repo.ts<br/>wikiGitStatus"]
  Site --> Project["project.ts<br/>readSiteConfig"]
  Site --> Wikis["wikis.ts<br/>listWikis, findWiki"]

  Browse --> Frontmatter["frontmatter.ts<br/>parseArticle, parseFrontmatter"]
  Lint["lint.ts<br/>lintArticle, lintWikis"] --> Frontmatter
  Lint --> Wikis
  Edit["edit.ts<br/>resolveEditTarget, resolveEditorCommand"] --> Browse
  Edit --> Config["config.ts"]
  Select["select.ts<br/>resolveWikiSelection"]
```

- `frontmatter.ts`: parses and serializes YAML frontmatter and supports partial patching (`patchArticle`) without corrupting custom fields.
- `render.ts`: unified/remark/rehype + Shiki Markdown renderer emitting `html`, `toc`, and `title`, plus `extractArticleLinks()` for graph building and publish-time broken-link detection.
- `browse.ts`: walks directory-backed `<slug>/index.md`/`.mdx` trees, skips dot-prefixed directories, and reads article metadata.
- `site.ts`: builds `WikiInfo[]`, `WikiTree[]`, `PageData` (doc or folder listing), and `SiteConfig` for live API routes and `apps/wiki/bin/export.mjs`.
- `select.ts`: pure static-export wiki selector implementing precedence and glob filtering.
- `lint.ts`: validates article structure, frontmatter, and template token budgets, skipping system wikis.
- `edit.ts`: resolves CLI edit targets (`wiki` or `wiki:slug`) and editor commands (`--editor` → `config.editor` → `$VISUAL` → `$EDITOR`).

### Data and Control Flow

#### Provenance Link & Artifact Rewriting (`render.ts`)

```mermaid
flowchart LR
  Link["Link or media URL in .meta/records/*.md"] --> External{"External http(s) / #anchor?"}
  External -->|"yes"| Keep["Keep href verbatim"]
  External -->|"no"| Sibling{"Matches sibling record in knownMetaRecordIds?"}
  Sibling -->|"yes"| Jump["Rewrite to #meta-<recordId>"]
  Sibling -->|"no"| Artifact{"Resolves under <slug>/.meta/artifacts/?"}
  Artifact -->|"yes"| ApiUrl["Rewrite to /api/doc/<wiki>/<slug>/meta/artifacts/<file>?<query>"]
  Artifact -->|"no"| InternalMeta{"Targets .meta/ or escapes wiki root?"}
  InternalMeta -->|"yes"| Neutralize["Neutralize to <code class='meta-unlinked-ref'>"]
  InternalMeta -->|"no"| ArticleRoute["Rewrite to /<wiki>/<resolved-article-slug>"]
```

### Interfaces and Contracts

#### Usage & Core Types

```ts
import {
  buildNavTree,
  extractArticleLinks,
  renderArticle,
  resolvePage,
  resolveWikiSelection,
  type PageData,
} from 'diffwiki-core';

const rendered = await renderArticle(markdown, {
  wiki: 'eng',
  slug: 'recipes/setup',
  metaRecordBaseDir: 'recipes/setup/.meta/records',
  metaArtifactUrlPrefix: '/api/doc/eng/recipes/setup/meta/artifacts',
});

const links = extractArticleLinks(markdown, { wiki: 'eng', slug: 'recipes/setup' });
const nav = await buildNavTree({ showSystem: false });
const page: PageData | null = await resolvePage('eng', 'recipes/setup');
const selection = resolveWikiSelection({ wikis: ['eng'], filter: ['recipes/**'] });
```

```ts
interface RenderContext {
  wiki: string;
  slug: string;
  headingIdPrefix?: string;
  metaRecordBaseDir?: string;
  metaArtifactUrlPrefix?: string;
  metaArtifactQuery?: string;
  knownMetaRecordIds?: ReadonlySet<string>;
}

interface RenderedArticle {
  html: string;
  toc: Array<{ slug: string; text: string; depth: number }>;
  title?: string;
}

type PageData =
  | { kind: 'doc'; wiki: string; slug: string; title: string; tags: string[]; html: string; toc: TocItem[]; path: string; graph?: LocalGraph }
  | { kind: 'listing'; wiki: string; slug: string; title: string; entries: ListingEntry[]; path: string };
```

#### `render.ts` & `frontmatter.ts`

| Export | Signature | Runtime | Usage |
| --- | --- | --- | --- |
| `renderArticle` | `(markdown: string, ctx: RenderContext) => Promise<RenderedArticle>` | Node | Render article or `.meta` record to Shiki HTML + `TocItem[]` with contextual link rewriting |
| `extractArticleLinks` | `(markdown: string, ctx: Pick<RenderContext, 'wiki' \| 'slug'>) => string[]` | Node | Extract resolved internal article targets for `diffwiki-graph` and `publishPage()` |
| `parseArticle` / `serializeArticle` | `(raw: string) => ParsedArticle` / `(article: SerializableArticle) => string` | Node | Round-trip YAML frontmatter and Markdown body |
| `patchArticle` | `(raw: string, patch: Partial<SerializableArticle>) => string` | Node | Update selected frontmatter fields while preserving unknown keys |

#### `browse.ts`, `site.ts`, `select.ts`, `lint.ts`, `edit.ts`

| Export | Signature | Runtime | Usage |
| --- | --- | --- | --- |
| `buildArticleTree` / `listArticleTree` | `(rootDir: string, opts?) => Promise<ArticleNode[]>` | Node | Walk directory articles skipping dot-prefixed dirs |
| `readArticle` | `(wiki: string, slug: string) => Promise<ArticleContent \| null>` | Node | Read `<slug>/index.md` or `index.mdx` with parsed metadata |
| `buildWikis` / `buildNavTree` / `resolvePage` / `buildSiteConfig` | `(opts?) => Promise<...>` | Node | Canonical site builders shared by `apps/wiki` live API and static export |
| `resolveWikiSelection` | `(opts: WikiSelection) => WikiSelectionResult` | Isomorphic | Resolve static-export wiki set (`--project` → `-w` → `--all` → cwd → `defaultWiki`) |
| `lintArticle` / `lintWikis` | `(target, opts?) => Promise<LintResult>` | Node | Validate article structure, frontmatter, and token budgets |
| `resolveEditTarget` / `resolveEditorCommand` | `(target?: string, editorFlag?: string) => Promise<...>` | Node | Resolve target file/dir and editor argv for `diffwiki edit` |

## Implementation

### Rendering Invariants

- Shiki transformer stamps `data-lang="<lang>"` on rendered `<pre>` elements so `apps/wiki`'s `ArticleBody.svelte` preserves language labels when upgrading code fences into interactive `CodeBlock` widgets.
- In provenance rendering (`metaRecordBaseDir` set), heading IDs are prefixed with `headingIdPrefix` (`meta-<recordId>-`) so multiple records rendered inline on `/<wiki>/<slug>/meta` never collide on anchor IDs.

## References

- [Core Overview](README.md)
- [History & Metadata Architecture](history-and-metadata.md)
- [Static Site Generation Architecture](../app/static-site-generation.md)
- Source: `libs/diffwiki-core/src/{render,browse,site,select,lint,frontmatter,edit}.ts`
