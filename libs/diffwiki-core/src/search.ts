import fs from 'node:fs/promises';
import path from 'node:path';
import { tokenize, type SearchDoc } from './bm25';
import { listArticleTree, wikiMeta } from './browse';
import { parseArticle } from './frontmatter';
import type { ArticleNode } from './types';
import { findWiki, listWikis } from './wikis';

// api -------------------------------------------------------------------------

/**
 * Build the search index: one {@link SearchDoc} per article, carrying routing
 * metadata (wiki/slug/title/tags) AND the pre-tokenized fields BM25 ranks.
 */
export async function buildSearchIndex(wiki?: string): Promise<SearchDoc[]> {
  const entries = wiki ? (await listWikis()).filter((w) => w.slug === wiki) : await listWikis();
  const out: SearchDoc[] = [];
  for (const e of entries) {
    try {
      const entry = await findWiki(e.slug);
      const wikiDir = path.resolve(entry?.path ?? e.path);
      if (entry?.audience === 'system') continue;
      if (isStatic()) {
        const wm = await wikiMeta(wikiDir);
        if (wm.audience === 'private' || wm.status === 'draft') continue;
      }
      await flatten(e.slug, wikiDir, await listArticleTree(e.slug), out);
    } catch {
      /* skip wikis whose content dir is missing/unreadable */
    }
  }
  return out;
}

// helpers ---------------------------------------------------------------------

const isStatic = (): boolean => process.env.DIFFWIKI_STATIC === '1';

async function readArticleParts(wikiDir: string, slug: string): Promise<{ tags: string[]; body: string }> {
  for (const ext of ['.mdx', '.md']) {
    try {
      const parsed = parseArticle(await fs.readFile(path.join(wikiDir, `${slug}${ext}`), 'utf8'));
      return { tags: parsed.tags, body: parsed.body };
    } catch {
      /* try next extension */
    }
  }
  return { tags: [], body: '' };
}

async function flatten(wiki: string, wikiDir: string, nodes: ArticleNode[], out: SearchDoc[]): Promise<void> {
  for (const n of nodes) {
    if (n.audience === 'system') continue;
    if (isStatic() && (n.audience === 'private' || n.status === 'draft')) continue;
    if (n.slug && !n.children) {
      const title = n.title ?? n.name;
      const { tags, body } = await readArticleParts(wikiDir, n.slug);
      out.push({
        wiki,
        slug: n.slug,
        title,
        tags,
        fields: {
          title: tokenize(title),
          tags: tokenize(tags.join(' ')),
          wiki: tokenize(wiki),
          body: tokenize(body),
        },
      });
    }
    if (n.children) await flatten(wiki, wikiDir, n.children, out);
  }
}
