import path from 'node:path';
import type { QueryHit, WikiEntry } from 'diffwiki-core';
import type { SearchResultItem } from './types';

// api -------------------------------------------------------------------------

export function hitToResult(hit: QueryHit, wikis: WikiEntry[]): SearchResultItem {
  const hitPath = hit.path.replace(/\\/g, '/');

  const wiki = wikis.find((w) => {
    const wikiPath = w.path.replace(/\\/g, '/');
    return hitPath.startsWith(wikiPath + '/') || hitPath === wikiPath;
  });

  if (wiki) {
    return {
      wiki: wiki.slug,
      slug: toSlug(path.relative(wiki.path, hit.path)),
      title: hit.title,
      snippet: hit.snippet,
      rawChunk: hit.rawChunk,
      cleanedChunk: hit.cleanedChunk,
      line: hit.line,
      snippetFromBody: hit.snippetFromBody,
      score: hit.score,
    };
  }

  return {
    wiki: hit.wiki,
    slug: fallbackSlug(hit.path),
    title: hit.title,
    snippet: hit.snippet,
    rawChunk: hit.rawChunk,
    cleanedChunk: hit.cleanedChunk,
    line: hit.line,
    snippetFromBody: hit.snippetFromBody,
    score: hit.score,
  };
}

// helpers ---------------------------------------------------------------------

const INDEX_RE = /^(index|readme)\.mdx?$/i;

function toSlug(relPath: string): string {
  const norm = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const stripped = norm.replace(/(?:^|\/)(?:index|readme)\.mdx?$/i, '');
  if (stripped !== norm) return stripped;
  return norm.replace(/\.mdx?$/i, '');
}

function fallbackSlug(filePath: string): string {
  const base = path.basename(filePath);
  if (INDEX_RE.test(base)) {
    const parent = path.basename(path.dirname(filePath));
    if (parent && parent !== '.' && parent !== path.sep) return parent;
  }
  return toSlug(base);
}
