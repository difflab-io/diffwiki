/**
 * Unified search provider contract and definition helper.
 *
 * All built-in and future search backends implement `SearchProvider` and are
 * constructed through `defineSearchProvider()` so availability checks, search
 * execution, optional indexing, and health diagnostics share one typed shape.
 *
 * @module
 */

import type { Diagnostic, QueryHit, QueryOptions, WikiEntry } from 'diffwiki-core';

// types -----------------------------------------------------------------------

/** Unified contract implemented by every search backend in `diffwiki-search`. */
export interface SearchProvider<N extends string = string> {
  /** Canonical engine identifier (for example `'native'`, `'ripgrep'`, `'qmd'`). */
  readonly name: N;
  /** Supported search sub-modes; the first entry is the provider's default type. */
  readonly types: readonly [string, ...string[]];
  /** Legacy or alternate engine names that normalize to `name`. */
  readonly aliases?: readonly string[];
  /** Optional display labels keyed by search type (defaults to `${name} · ${type}`). */
  readonly modeLabels?: Readonly<Record<string, string>>;
  /** Probe whether the backend and its runtime dependencies are available. */
  isAvailable(): Promise<boolean>;
  /** Execute a search query against the provided wikis. */
  search(term: string, wikis: WikiEntry[], opts?: QueryOptions): Promise<QueryHit[]>;
  /** Optional index rebuild hook for index-backed backends. */
  index?(wikis: WikiEntry[], opts?: { embed?: boolean }): Promise<{ indexed: number }>;
  /** Report health and readiness diagnostics for `diffwiki doctor`. */
  checkHealth(): Promise<Diagnostic[]>;
}

// api -------------------------------------------------------------------------

/**
 * Validate and freeze a search provider definition.
 *
 * Preserves literal `name` and `types` inference while guaranteeing non-empty
 * metadata at definition time.
 */
export function defineSearchProvider<const T extends SearchProvider>(provider: T): T {
  validateProvider(provider);
  return Object.freeze({
    ...provider,
    types: Object.freeze([...provider.types]),
    ...(provider.aliases ? { aliases: Object.freeze([...provider.aliases]) } : {}),
    ...(provider.modeLabels ? { modeLabels: Object.freeze({ ...provider.modeLabels }) } : {}),
  }) as T;
}

// helpers ---------------------------------------------------------------------

function validateProvider(provider: SearchProvider): void {
  if (typeof provider.name !== 'string' || provider.name.trim().length === 0) {
    throw new Error('search provider name must be a non-empty string');
  }
  if (!Array.isArray(provider.types) || provider.types.length === 0) {
    throw new Error(`search provider "${provider.name}" must declare at least one type`);
  }
  if (provider.types.some((t) => typeof t !== 'string' || t.trim().length === 0)) {
    throw new Error(`search provider "${provider.name}" types must be non-empty strings`);
  }
  if (provider.aliases?.some((a) => typeof a !== 'string' || a.trim().length === 0)) {
    throw new Error(`search provider "${provider.name}" aliases must be non-empty strings`);
  }
}
