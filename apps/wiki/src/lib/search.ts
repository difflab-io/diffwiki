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
    slug: toSlug(path.basename(hit.path)),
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

function toSlug(relPath: string): string {
  return relPath.replace(/\\/g, '/').replace(/\.mdx?$/i, '');
}
