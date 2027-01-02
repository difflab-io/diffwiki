# `articles.ts` & `frontmatter.ts`: software architecture

## Overview

`articles.ts` provides `ArticleService` (`defineService()`) along with directory-backed article creation (`<slug>/index.md`), body/frontmatter updates, tag operations, non-destructive removal (`index.md` only, preserving `.meta/`), and CLI editor target/command resolution (`resolveEditTarget`, `resolveEditorCommand`). `frontmatter.ts` parses, serializes, and patches YAML frontmatter while keeping unknown fields intact.

## Requirement

### Functional

- Parse `[wiki[/folder]:]title` and `[wiki[/folder]:]slug` targets cleanly and reject dot-prefixed segments (such as `.meta`) with `InvalidTargetError`.
- Enforce `assertWikiWritable()` on every create, update, tag, and remove operation.
- Seed `<slug>/.meta/META.md` when creating an article and preserve `<slug>/.meta/` when removing an article.
- Patch individual YAML frontmatter fields (`patchArticle`) without stripping unknown user keys.

### Non-Functional

- Data safety: never fall back to flat `<slug>.md` reads or clobber unrelated frontmatter metadata.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  CLI["cmd/article.ts, cmd/tags.ts, cmd/wiki.ts"] --> Articles["articles.ts (ArticleService)"]
  Articles --> Browse["browse.ts"]
  Articles --> Wikis["wikis.ts (assertWikiWritable)"]
  Articles --> FM["frontmatter.ts"]
  Articles --> Meta["meta.ts (ensureArticleMeta)"]
  Articles --> Config["config/"]
  Articles --> Repo["repo.ts"]
  Articles --> Store["store/"]
```

### Interfaces and Contracts

```ts
import { addTags, createArticle, patchArticle, removeArticle, resolveEditorCommand } from 'diffwiki-core';

const created = await createArticle({
  target: 'personal/tooling:Mise Setup',
  tags: ['tooling', 'setup'],
  body: '# Mise Setup\n\nRun `mise install`.\n',
});
await addTags('personal/tooling:mise-setup', ['cli']);
const patched = patchArticle(rawMarkdown, { status: 'published' });
await removeArticle('personal/tooling:mise-setup'); // keeps .meta/
const editorArgv = await resolveEditorCommand();
```

#### `articles.ts`

```ts
interface ArticleUpdates {
  title?: string;
  body?: string;
  tags?: string[];
  audience?: Audience;
  status?: PublishStatus;
}

function parseAddTarget(raw: string): { wiki?: string; title: string };
function parsePathTarget(raw: string): { wiki?: string; slug: string };
function createArticle(opts: { target: string; body?: string; tags?: string[]; audience?: Audience; status?: PublishStatus }): Promise<Article>;
function updateArticle(target: string, updates: ArticleUpdates): Promise<Article>;
function updateArticleBody(target: string, body: string): Promise<Article>;
function addTags(target: string, tags: string[]): Promise<Article>;
function removeTags(target: string, tags: string[]): Promise<Article>;
function setTags(target: string, tags: string[]): Promise<Article>;
function setArticleMeta(target: string, patch: Partial<ArticleUpdates>): Promise<Article>;
function removeArticle(target: string): Promise<string>;
const ArticleService: ServiceFactory<ArticleServiceDeps, ArticleServiceApi>;
function resolveEditTarget(target: string | undefined, cwd: string): Promise<EditTarget>;
function resolveEditorCommand(editorFlag?: string): Promise<string[] | undefined>;
```

#### `frontmatter.ts`

```ts
function stripFrontmatter(raw: string): string;
function parseFrontmatter(raw: string): Record<string, unknown>;
function parseArticle(raw: string): ParsedArticle;
function serializeArticle(article: SerializableArticle): string;
function patchArticle(raw: string, patch: Partial<SerializableArticle>): string;
```

## Implementation

- Editor precedence in `resolveEditorCommand`: `--editor` flag → `config.editor` → `$VISUAL` → `$EDITOR`.

## References

- [Core Overview](index.md)
- [`meta.ts` & `templates.ts`](meta.md)
- Source: `libs/diffwiki-core/src/{articles,frontmatter}.ts`
