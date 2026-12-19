/**
 * Wiki selection for `diffwiki site export` — resolve which wiki slugs to
 * keep given `--filter` / `--exclude` glob patterns. Pure (no I/O).
 *
 * @module
 */

// types -----------------------------------------------------------------------

export interface WikiSelection {
  /** Include globs; when empty/undefined, every candidate wiki is included. */
  filter?: string[];
  /** Exclude globs, applied after the filter. */
  exclude?: string[];
}

export interface WikiSelectionResult {
  /** Wiki slugs to keep, in the input order. */
  included: string[];
  /** Human-readable problems (unmatched pattern, empty result). Empty => OK. */
  errors: string[];
}

// api -------------------------------------------------------------------------

export function resolveWikiSelection(all: string[], sel: WikiSelection = {}): WikiSelectionResult {
  const filter = sel.filter ?? [];
  const exclude = sel.exclude ?? [];
  const errors: string[] = [];

  for (const p of filter) {
    if (!all.some((n) => globToRegExp(p).test(n))) errors.push(`--filter "${p}" matched no wikis`);
  }
  for (const p of exclude) {
    if (!all.some((n) => globToRegExp(p).test(n))) errors.push(`--exclude "${p}" matched no wikis`);
  }

  let included = filter.length > 0 ? all.filter((n) => matchesAny(n, filter)) : [...all];
  included = included.filter((n) => !matchesAny(n, exclude));

  const hasSelectionFlags = filter.length > 0 || exclude.length > 0;
  if (included.length === 0 && hasSelectionFlags && errors.length === 0) {
    errors.push('no wikis left to export after applying --filter/--exclude');
  }
  return { included, errors };
}

// helpers ---------------------------------------------------------------------

function globToRegExp(glob: string): RegExp {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`);
}

function matchesAny(name: string, patterns: string[]): boolean {
  return patterns.some((p) => globToRegExp(p).test(name));
}
