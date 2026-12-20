import { defineService } from '@diffwiki/tsutils/service';
import { listWikis, showSystemEnabled } from 'diffwiki-core';
import { listSearchModes, resolveDefaultSearchMode, search, type SearchMode } from 'diffwiki-search';
import { hitToResult } from '../../../search';
import type { SearchResultItem } from '../../../types';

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

export interface SearchInput {
  q: string;
  wiki?: string;
  prefix?: string;
  engine?: string;
  type?: string;
}

export interface SearchServiceDeps {
  showSystemEnabled: typeof showSystemEnabled;
  listWikis: typeof listWikis;
  search: typeof search;
  listSearchModes: typeof listSearchModes;
  resolveDefaultSearchMode: typeof resolveDefaultSearchMode;
  now: () => number;
}

export interface SearchService {
  search(input: SearchInput): Promise<SearchResponse>;
  getModes(): Promise<SearchModesResponse>;
}

// api -------------------------------------------------------------------------

/** Create the app-level search service owning query timing, fallback warnings, and search modes. */
export const createSearchService = defineService<SearchService, SearchServiceDeps>({
  name: 'search',
  defaults: () => ({
    showSystemEnabled,
    listWikis,
    search,
    listSearchModes,
    resolveDefaultSearchMode,
    now: () => Date.now(),
  }),
  create: ({ logger, deps }) => ({
    async search(input: SearchInput): Promise<SearchResponse> {
      const q = input.q.trim();
      if (!q) return { q: input.q, results: [], tookMs: 0 };

      const started = deps.now();
      const showSystem = await deps.showSystemEnabled();
      const [outcome, wikis] = await Promise.all([
        deps.search(q, {
          engine: input.engine,
          wiki: input.wiki,
          prefix: input.prefix,
          type: input.type,
          showSystem,
        }),
        deps.listWikis(),
      ]);
      const tookMs = deps.now() - started;

      if (outcome.error) {
        logger.warn('search engine fallback', {
          q,
          requestedEngine: input.engine,
          engine: outcome.engine,
          error: outcome.error,
        });
      }

      const results = outcome.hits.map((hit) => hitToResult(hit, wikis));
      logger.debug('search completed', {
        q,
        engine: outcome.engine,
        hits: results.length,
        tookMs,
      });

      return { q: input.q, results, tookMs, engineError: outcome.error, engine: outcome.engine };
    },
    async getModes(): Promise<SearchModesResponse> {
      const [modes, def] = await Promise.all([deps.listSearchModes(), deps.resolveDefaultSearchMode()]);
      logger.debug('loaded search modes', {
        count: modes.length,
        defaultEngine: def.engine,
        defaultType: def.type,
      });
      return { modes, default: def };
    },
  }),
});

/** Default search service singleton for SvelteKit routes and API handlers. */
export const searchService = createSearchService();
