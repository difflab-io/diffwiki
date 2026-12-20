import { createLibLogger } from '@diffwiki/tsutils/logx';
import type { Logger } from '@logtape/logtape';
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

export interface SearchServiceOptions {
  readonly showSystemEnabled?: typeof showSystemEnabled;
  readonly listWikis?: typeof listWikis;
  readonly search?: typeof search;
  readonly listSearchModes?: typeof listSearchModes;
  readonly resolveDefaultSearchMode?: typeof resolveDefaultSearchMode;
  readonly now?: () => number;
  readonly logger?: Logger;
}

// api -------------------------------------------------------------------------

/** App-level search service owning query timing, fallback warnings, and search modes. */
export class SearchService {
  private readonly showSystemEnabledFn: typeof showSystemEnabled;
  private readonly listWikisFn: typeof listWikis;
  private readonly searchFn: typeof search;
  private readonly listSearchModesFn: typeof listSearchModes;
  private readonly resolveDefaultSearchModeFn: typeof resolveDefaultSearchMode;
  private readonly nowFn: () => number;
  private readonly logger: Logger;

  constructor(options: SearchServiceOptions = {}) {
    this.showSystemEnabledFn = options.showSystemEnabled ?? showSystemEnabled;
    this.listWikisFn = options.listWikis ?? listWikis;
    this.searchFn = options.search ?? search;
    this.listSearchModesFn = options.listSearchModes ?? listSearchModes;
    this.resolveDefaultSearchModeFn = options.resolveDefaultSearchMode ?? resolveDefaultSearchMode;
    this.nowFn = options.now ?? (() => Date.now());
    this.logger = options.logger ?? createLibLogger('diffwiki', 'search');
  }

  async search(input: SearchInput): Promise<SearchResponse> {
    const q = input.q.trim();
    if (!q) return { q: input.q, results: [], tookMs: 0 };

    const started = this.nowFn();
    const showSystem = await this.showSystemEnabledFn();
    const [outcome, wikis] = await Promise.all([
      this.searchFn(q, {
        engine: input.engine,
        wiki: input.wiki,
        prefix: input.prefix,
        type: input.type,
        showSystem,
      }),
      this.listWikisFn(),
    ]);
    const tookMs = this.nowFn() - started;

    if (outcome.error) {
      this.logger.warn('search engine fallback', {
        q,
        requestedEngine: input.engine,
        engine: outcome.engine,
        error: outcome.error,
      });
    }

    const results = outcome.hits.map((hit) => hitToResult(hit, wikis));
    this.logger.debug('search completed', {
      q,
      engine: outcome.engine,
      hits: results.length,
      tookMs,
    });

    return { q: input.q, results, tookMs, engineError: outcome.error, engine: outcome.engine };
  }

  async getModes(): Promise<SearchModesResponse> {
    const [modes, def] = await Promise.all([this.listSearchModesFn(), this.resolveDefaultSearchModeFn()]);
    this.logger.debug('loaded search modes', {
      count: modes.length,
      defaultEngine: def.engine,
      defaultType: def.type,
    });
    return { modes, default: def };
  }
}

/** Default search service singleton for SvelteKit routes and API handlers. */
export const searchService = new SearchService();
