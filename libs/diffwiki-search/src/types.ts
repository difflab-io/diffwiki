/**
 * Shared search domain types across native BM25, ripgrep, and qmd backends.
 *
 * @module
 */

import type { QueryHit, QueryOptions, WikiEntry } from 'diffwiki-core';

// types -----------------------------------------------------------------------

export type SearchEngineName = 'native' | 'ripgrep' | 'qmd';

export interface SearchMode {
  engine: SearchEngineName;
  type: string;
  label: string;
  available: boolean;
}

export interface SearchOutcome {
  /** The hits to display (from the resolved engine, or from native on fallback). */
  hits: QueryHit[];
  /** The engine that was resolved and attempted. */
  engine: SearchEngineName;
  /** True when native BM25 produced `hits` because the engine failed or was unavailable. */
  fellBackToNative: boolean;
  /** The captured failure message from the engine, when it errored. */
  error?: string;
}

export interface IndexOutcome {
  engine: SearchEngineName;
  indexed: number;
  skippedReason?: string;
}

export interface SearchExpansion {
  type: 'lex' | 'vec' | 'hyde';
  query: string;
}

export interface PublishableSearchIndexOptions {
  /** Restrict index to specific wiki slugs. */
  include?: ReadonlySet<string>;
  /** Exclude private and draft content (defaults to `DIFFWIKI_STATIC === '1'`). */
  staticMode?: boolean;
}

export interface SearchBackendContext {
  wikis: WikiEntry[];
  home: string;
  opts?: QueryOptions;
}

export interface WikiTarget {
  slug: string;
  path: string;
}
