import { listWikis, showSystemEnabled } from 'diffwiki-core';
import { listSearchModes, resolveDefaultSearchMode, search, type SearchMode } from 'diffwiki-search';
import { hitToResult } from '../search';
import type { SearchResultItem } from '../types';

// types -----------------------------------------------------------------------

export interface SearchResponse {
  q: string;
  results: SearchResultItem[];
  tookMs: number;
  engineError?: string;
  engine?: string;
}

export interface SearchModesResponse {
  modes: SearchMode[];
  default: { engine: string; type: string };
}

export interface RunSearchInput {
  q: string;
  wiki?: string;
  prefix?: string;
  engine?: string;
  type?: string;
}

// api -------------------------------------------------------------------------

export async function runSearch(data: RunSearchInput): Promise<SearchResponse> {
  const q = data.q.trim();
  if (!q) return { q: data.q, results: [], tookMs: 0 };

  const started = Date.now();
  const showSystem = await showSystemEnabled();
  const [outcome, wikis] = await Promise.all([
    search(q, {
      engine: data.engine,
      wiki: data.wiki,
      prefix: data.prefix,
      type: data.type,
      showSystem,
    }),
    listWikis(),
  ]);
  const tookMs = Date.now() - started;

  const results = outcome.hits.map((hit) => hitToResult(hit, wikis));
  return { q: data.q, results, tookMs, engineError: outcome.error, engine: outcome.engine };
}

export async function getSearchModes(): Promise<SearchModesResponse> {
  const [modes, def] = await Promise.all([listSearchModes(), resolveDefaultSearchMode()]);
  return { modes, default: def };
}
