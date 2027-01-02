import path from 'node:path';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';
import rehypeSlug from 'rehype-slug';
import rehypeShiki from '@shikijs/rehype';
import rehypeStringify from 'rehype-stringify';
import { visit, SKIP } from 'unist-util-visit';
import { toString as hastToString } from 'hast-util-to-string';
import type { Root, Element } from 'hast';
import type { TocItem } from './types';

// types -----------------------------------------------------------------------

export type { TocItem };

/**
 * Route context for an article being rendered — used both to rewrite relative
 * inter-page links into in-app routes and to resolve links to `wiki/slug` graph
 * node ids.
 */
export interface RenderContext {
  /** Wiki slug (first route segment). */
  wiki: string;
  /** Article route slug (path within the wiki, no extension), e.g. "a/b/deep". */
  slug: string;
  /**
   * True for a directory index page: relative links resolve against the folder
   * (`slug`) itself, not its parent — so `./sub` from `guide/index.md` -> `guide/sub`.
   */
  isIndex?: boolean;
  /**
   * Deployment base path (e.g. `/my-repo/`) stripped from absolute route links so
   * the wiki segment resolves cleanly. Defaults to `DIFFWIKI_BASE`.
   */
  base?: string;
  /**
   * When rendering a `.meta/records/*.md` provenance record, set to the sibling
   * record IDs rendered on the same `/meta` page so `./<id>.md` resolves to
   * `#meta-<id>`, `../artifacts/<file>` resolves to the artifact API route, and
   * unroutable `.meta/` / local file paths render as inline code instead of
   * broken 404 article links.
   */
  metaRecordIds?: ReadonlySet<string>;
  /**
   * Optional query string (e.g. `?rev=abc1234` or `?draft=personal`) appended
   * to rewritten `.meta/artifacts/` URLs so historical revs and draft lenses
   * serve the matching commit's artifacts.
   */
  metaArtifactQuery?: string;
}

/** The result of rendering an article body to HTML. */
export interface RenderedArticle {
  /** Fully-rendered, Shiki-highlighted HTML — mounted directly on the client (no eval). */
  html: string;
  /** h2/h3 headings collected during render, in document order. */
  toc: TocItem[];
  /**
   * Internal outgoing links as `wiki/slug` node ids, de-duplicated, in document
   * order.
   */
  links: string[];
}

// api -------------------------------------------------------------------------

/**
 * Extract internal outgoing links (`wiki/slug` node ids) from markdown without
 * running Shiki syntax highlighting or HTML stringification.
 */
export async function extractArticleLinks(body: string, ctx: RenderContext): Promise<string[]> {
  const links: string[] = [];
  const processor = unified().use(remarkParse).use(remarkGfm).use(remarkRehype).use(rehypeCollectLinks, links, ctx);
  const tree = processor.parse(body);
  await processor.run(tree);
  return links;
}

/**
 * Render an article body (markdown) to Shiki-highlighted HTML plus its table of
 * contents. Rewrites relative inter-page links to in-app routes and collects the
 * article's internal outgoing links (`wiki/slug` node ids) for the knowledge graph.
 */
export async function renderArticle(body: string, ctx: RenderContext): Promise<RenderedArticle> {
  const toc: TocItem[] = [];
  const links: string[] = [];
  const preProcessor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkRehype)
    .use(rehypeSlug)
    .use(rehypeCollectToc, toc)
    .use(rehypeCollectLinks, links, ctx)
    .use(rehypeStripLeadingH1)
    .use(rehypeMarkMermaid)
    .use(rehypeRewriteLinks, ctx)
    .use(rehypeWrapTables);
  const parsed = preProcessor.parse(body);
  const hast = (await preProcessor.run(parsed)) as Root;
  const highlighted = (await shikiProcessor.run(hast)) as Root;
  const html = unified().use(rehypeStringify).stringify(highlighted);
  return { html, toc, links };
}

// helpers ---------------------------------------------------------------------

const LANG_ALIASES: Record<string, string> = {
  'c#': 'csharp',
  cs: 'csharp',
  'c++': 'cpp',
  cxx: 'cpp',
  hs: 'haskell',
  ex: 'elixir',
};

const shikiProcessor = unified()
  .use(rehypeShiki, {
    themes: { light: 'github-light', dark: 'github-dark' },
    defaultColor: false,
    langs: [],
    lazy: true,
    langAlias: LANG_ALIASES,
    defaultLanguage: 'plaintext',
    fallbackLanguage: 'plaintext',
    transformers: [
      {
        pre(node) {
          if (this.options.lang) {
            node.properties['data-lang'] = this.options.lang;
          }
        },
      },
    ],
  })
  .freeze();

function isNonRelativeHref(href: string): boolean {
  if (href === '') return true;
  if (href.startsWith('/') || href.startsWith('#') || href.startsWith('?')) return true;
  if (href.startsWith('//')) return true;
  return /^[a-z][a-z0-9+.-]*:/i.test(href);
}

function encodePathSegments(relPath: string): string {
  return relPath
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function resolveMetaArtifactUrl(pathPart: string, ctx: RenderContext): string | null {
  const slugDir = ctx.isIndex ? ctx.slug || '.' : path.posix.dirname(ctx.slug || '.');
  const recordDir = slugDir === '.' ? '.meta/records' : `${slugDir}/.meta/records`;
  const normalized = path.posix.normalize(path.posix.join(recordDir, pathPart));
  const artifactsPrefix = slugDir === '.' ? '.meta/artifacts/' : `${slugDir}/.meta/artifacts/`;
  if (!normalized.startsWith(artifactsPrefix)) return null;
  const relArtifact = normalized.slice(artifactsPrefix.length);
  if (!relArtifact || relArtifact.startsWith('..') || relArtifact.split('/').some((s) => s === '.' || s === '..')) {
    return null;
  }
  const baseRaw = (ctx.base ?? process.env.DIFFWIKI_BASE ?? '').replace(/\/+$/, '');
  const slugSegs = ctx.slug ? `/${encodePathSegments(ctx.slug)}` : '';
  const query = ctx.metaArtifactQuery ?? '';
  return `${baseRaw}/api/doc/${encodeURIComponent(ctx.wiki)}${slugSegs}/meta/artifacts/${encodePathSegments(relArtifact)}${query}`;
}

function isUnroutableMetaPath(rawPath: string, normalized: string): boolean {
  if (rawPath.includes('.meta/') || rawPath.startsWith('.meta/')) return true;
  if (rawPath.startsWith('../attachments/') || rawPath.startsWith('../local/')) return true;
  if (normalized.startsWith('..')) return true;
  return false;
}

function convertAnchorToCode(node: Element): void {
  node.tagName = 'code';
  node.properties = { className: ['meta-unlinked-ref'] };
}

function rewriteMetaRelativeLink(node: Element, pathPart: string, suffix: string, ctx: RenderContext): boolean {
  if (!ctx.metaRecordIds) return false;
  const artifactUrl = resolveMetaArtifactUrl(pathPart, ctx);
  if (artifactUrl) {
    node.properties = { ...node.properties, href: `${artifactUrl}${suffix}` };
    return true;
  }
  const siblingMatch = /^(?:\.\/)?([^/]+)\.md$/i.exec(pathPart);
  if (siblingMatch) {
    const stem = siblingMatch[1];
    if (!/^(index|readme)$/i.test(stem)) {
      if (ctx.metaRecordIds.has(stem)) {
        node.properties = { ...node.properties, href: `#meta-${stem}` };
      } else {
        convertAnchorToCode(node);
      }
      return true;
    }
  }
  const slugDir = ctx.isIndex ? ctx.slug || '.' : path.posix.dirname(ctx.slug || '.');
  const recordDir = slugDir === '.' ? '.meta/records' : `${slugDir}/.meta/records`;
  const normalized = path.posix.normalize(path.posix.join(recordDir, pathPart));
  if (isUnroutableMetaPath(pathPart, normalized) || normalized.includes('/.meta/') || normalized.startsWith('.meta/')) {
    convertAnchorToCode(node);
    return true;
  }
  const resolved = normalized
    .replace(/\.(mdx?)$/i, '')
    .replace(/(^|\/)(index|readme)$/i, '$1')
    .replace(/\/+$/, '')
    .replace(/^\/+/, '');
  node.properties = {
    ...node.properties,
    href: `/${ctx.wiki}${resolved ? `/${resolved}` : ''}${suffix}`,
  };
  return true;
}

function rewriteMetaMediaNode(node: Element, ctx: RenderContext): void {
  if (!ctx.metaRecordIds) return;
  if (node.tagName !== 'img' && node.tagName !== 'video' && node.tagName !== 'source') return;
  const raw = node.properties?.src;
  if (typeof raw !== 'string' || isNonRelativeHref(raw)) return;
  const pathPart = raw.replace(/[#?].*$/, '');
  const artifactUrl = resolveMetaArtifactUrl(pathPart, ctx);
  if (!artifactUrl) return;
  node.properties = {
    ...node.properties,
    src: artifactUrl,
    ...(node.tagName === 'img' ? { loading: 'lazy' } : {}),
  };
}

function rehypeRewriteLinks(ctx: RenderContext) {
  const slugDir = ctx.isIndex ? ctx.slug || '.' : path.posix.dirname(ctx.slug || '.');
  return (tree: Root) => {
    visit(tree, 'element', (node: Element) => {
      if (node.tagName !== 'a') {
        rewriteMetaMediaNode(node, ctx);
        return;
      }
      const raw = node.properties?.href;
      if (typeof raw !== 'string' || isNonRelativeHref(raw)) return;

      const suffixMatch = /[#?].*$/.exec(raw);
      const suffix = suffixMatch ? suffixMatch[0] : '';
      const pathPart = suffix ? raw.slice(0, raw.length - suffix.length) : raw;
      if (pathPart === '') return;

      if (rewriteMetaRelativeLink(node, pathPart, suffix, ctx)) return;

      const joined = path.posix.join(slugDir === '.' ? '' : slugDir, pathPart);
      const normalized = path.posix.normalize(joined);

      const toRoute = (p: string) =>
        p
          .replace(/\.(mdx?)$/i, '')
          .replace(/(^|\/)(index|readme)$/i, '$1')
          .replace(/\/+$/, '')
          .replace(/^\/+/, '');

      if (normalized.startsWith('../')) {
        const sibling = normalized.slice(3);
        if (sibling === '' || sibling.startsWith('..')) return;
        node.properties = { ...node.properties, href: `/${toRoute(sibling)}${suffix}` };
        return;
      }
      if (normalized.startsWith('..')) return;

      const resolved = toRoute(normalized);
      node.properties = {
        ...node.properties,
        href: `/${ctx.wiki}${resolved ? `/${resolved}` : ''}${suffix}`,
      };
    });
  };
}

function rehypeCollectToc(toc: TocItem[]) {
  return (tree: Root) => {
    visit(tree, 'element', (node: Element) => {
      if (node.tagName !== 'h2' && node.tagName !== 'h3') return;
      const id = node.properties?.id;
      if (!id) return;
      toc.push({ slug: String(id), text: hastToString(node), depth: node.tagName === 'h2' ? 2 : 3 });
    });
  };
}

function isExternalHref(href: string): boolean {
  if (!href) return true;
  if (href.startsWith('#')) return true;
  if (href.startsWith('//')) return true;
  return /^[a-z][a-z0-9+.-]*:/i.test(href);
}

function resolveHref(href: string, ctx: RenderContext): string | null {
  if (isExternalHref(href)) return null;

  const clean = (p: string): string =>
    p
      .replace(/[?#].*$/, '')
      .replace(/\.(mdx?|html)$/i, '')
      .replace(/(^|\/)(index|readme)$/i, '$1')
      .replace(/\/+$/, '');

  const target = clean(href);
  if (!target) return null;

  if (target.startsWith('/')) {
    const base = ctx.base ?? process.env.DIFFWIKI_BASE ?? '';
    const baseSegs = base.split('/').filter(Boolean);
    let segs = target.split('/').filter(Boolean);
    if (baseSegs.length > 0 && baseSegs.every((b, i) => segs[i] === b)) {
      segs = segs.slice(baseSegs.length);
    }
    if (segs.length < 2) return null;
    return segs.join('/');
  }

  const dir = ctx.isIndex ? ctx.slug : ctx.slug.includes('/') ? ctx.slug.slice(0, ctx.slug.lastIndexOf('/')) : '';
  const baseSegs = dir ? dir.split('/') : [];
  const out = [...baseSegs];
  for (const seg of target.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (out.length === 0) return null;
      out.pop();
      continue;
    }
    out.push(seg);
  }
  if (out.length === 0) return null;
  return `${ctx.wiki}/${out.join('/')}`;
}

function rehypeCollectLinks(links: string[], ctx: RenderContext) {
  const seen = new Set<string>();
  return (tree: Root) => {
    visit(tree, 'element', (node: Element) => {
      if (node.tagName !== 'a') return;
      const href = node.properties?.href;
      if (typeof href !== 'string') return;
      const id = resolveHref(href, ctx);
      if (!id || seen.has(id)) return;
      seen.add(id);
      links.push(id);
    });
  };
}

function rehypeStripLeadingH1() {
  return (tree: Root) => {
    let removed = false;
    visit(tree, 'element', (node: Element, index, parent) => {
      if (!removed && node.tagName === 'h1' && parent && index != null) {
        parent.children.splice(index, 1);
        removed = true;
        return [SKIP, index];
      }
    });
  };
}

function rehypeMarkMermaid() {
  return (tree: Root) => {
    visit(tree, 'element', (node: Element) => {
      if (node.tagName !== 'pre') return;
      const code = node.children.find((c): c is Element => c.type === 'element' && c.tagName === 'code');
      const cls = (code?.properties?.className as string[] | undefined) ?? [];
      if (!code || !cls.includes('language-mermaid')) return;
      const source = hastToString(code);
      node.properties = { className: ['mermaid'] };
      node.children = [{ type: 'text', value: source }];
    });
  };
}

function rehypeWrapTables() {
  return (tree: Root) => {
    visit(tree, 'element', (node: Element, index, parent) => {
      if (node.tagName !== 'table' || !parent || index == null) return;
      const parentClasses =
        parent.type === 'element' && Array.isArray(parent.properties?.className)
          ? (parent.properties.className as string[])
          : [];
      if (parent.type === 'element' && parent.tagName === 'div' && parentClasses.includes('prose-table')) {
        return;
      }
      const wrapper: Element = {
        type: 'element',
        tagName: 'div',
        properties: { className: ['prose-table'] },
        children: [node],
      };
      parent.children[index] = wrapper;
      return [SKIP, index + 1];
    });
  };
}
