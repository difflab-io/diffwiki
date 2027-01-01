# `render.ts`: software architecture

## Overview

`libs/diffwiki-core/src/render.ts` transforms Markdown/MDX articles and `.meta/records/*.md` provenance documents into CSP-safe Shiki HTML and nested `TocItem[]` outlines, and extracts internal article links (`extractArticleLinks`) shared by `diffwiki-graph/server` and `publishPage()`.

## Requirement

### Functional

- Highlight fenced code blocks with Shiki at render time, preserving `data-lang` on `<pre>` elements for client-side `CodeBlock` hydration.
- Generate deterministic heading anchor IDs (with optional `headingIdPrefix` so multiple `/meta` records never collide on IDs) and extract `TocItem[]`.
- Resolve relative links in `.meta/records/*.md` from `<slug>/.meta/records/` so the exact same paths work in GitHub PRs and `/<wiki>/<slug>/meta`, rewriting `../artifacts/<file>` URLs to the artifact API endpoint and neutralizing unroutable `.meta/` links to `<code class="meta-unlinked-ref">`.
- Extract normalized internal article target IDs (`extractArticleLinks`) for graph edge assembly and broken-link publish warnings.

### Non-Functional

- CSP safety: emit static Shiki HTML with zero `eval` or inline scripts.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  Site["site.ts"] --> Render["render.ts"]
  History["history.ts"] --> Render
  Publish["publish.ts (extractArticleLinks)"] --> Render
  Graph["diffwiki-graph/server (extractArticleLinks)"] --> Render
  Render --> Unified["unified / remark / rehype / shiki"]
```

### Data and Control Flow

```mermaid
flowchart LR
  Link["Link or media URL in .meta/records/*.md"] --> External{"External http(s) / #anchor?"}
  External -->|"yes"| Keep["Keep href verbatim"]
  External -->|"no"| Sibling{"Matches knownMetaRecordIds?"}
  Sibling -->|"yes"| Jump["Rewrite to #meta-<recordId>"]
  Sibling -->|"no"| Artifact{"Under <slug>/.meta/artifacts/?"}
  Artifact -->|"yes"| ApiUrl["Rewrite to /api/doc/<wiki>/<slug>/meta/artifacts/<file>?<query>"]
  Artifact -->|"no"| InternalMeta{"Targets .meta/ or escapes wiki root?"}
  InternalMeta -->|"yes"| Neutralize["Neutralize to <code class='meta-unlinked-ref'>"]
  InternalMeta -->|"no"| ArticleRoute["Rewrite to /<wiki>/<resolved-slug>"]
```

### Interfaces and Contracts

```ts
import { extractArticleLinks, renderArticle, type RenderedArticle } from 'diffwiki-core';

const rendered: RenderedArticle = await renderArticle(markdown, {
  wiki: 'eng',
  slug: 'recipes/setup',
  headingIdPrefix: 'meta-20261224-pr-',
  metaRecordBaseDir: 'recipes/setup/.meta/records',
  metaArtifactUrlPrefix: '/api/doc/eng/recipes/setup/meta/artifacts',
});
const links = extractArticleLinks(markdown, { wiki: 'eng', slug: 'recipes/setup' });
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
  toc: TocItem[];
  title?: string;
}

function renderArticle(markdown: string, ctx: RenderContext): Promise<RenderedArticle>;
function extractArticleLinks(markdown: string, ctx: Pick<RenderContext, 'wiki' | 'slug'>): string[];
```

## Implementation

- Relative `../artifacts/<file>` rewriting runs across `<img>`, `<video>`, `<source>`, and `<a>` attributes, preserving `?rev=`, `?draft=`, `?pr=`, and `?branch=` query parameters via `metaArtifactQuery`.

## References

- [Core Overview](index.md)
- [`history.ts`](history.md)
- [`site.ts`, `browse.ts` & `select.ts`](site.md)
- Source: `libs/diffwiki-core/src/render.ts`
