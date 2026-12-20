/**
 * Lightweight SemVer parsing and comparison helpers.
 *
 * @module
 */

// types -----------------------------------------------------------------------

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: Array<string | number>;
}

// api -------------------------------------------------------------------------

/** Parse a SemVer string (e.g. "0.22.0" or "0.23.0-rc.1"), or return null when invalid. */
export function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = raw.trim().replace(/^v/, '');
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(cleaned);
  if (!match) return null;
  const prerelease = match[4] ? match[4].split('.').map((part) => (/^\d+$/.test(part) ? Number(part) : part)) : [];
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease,
  };
}

/** Compare two SemVer strings: negative if a < b, 0 if equal, positive if a > b. */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) {
    throw new RangeError(`invalid SemVer comparison: "${a}" vs "${b}"`);
  }
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;
  return comparePrerelease(pa.prerelease, pb.prerelease);
}

/** Return the highest SemVer among the supplied strings. */
export function maxSemver(first: string, ...rest: string[]): string {
  let max = first;
  for (const candidate of rest) {
    if (compareSemver(candidate, max) > 0) max = candidate;
  }
  return max;
}

// helpers ---------------------------------------------------------------------

function comparePrerelease(aPre: readonly (string | number)[], bPre: readonly (string | number)[]): number {
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;
  const len = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < len; i++) {
    if (i >= aPre.length) return -1;
    if (i >= bPre.length) return 1;
    const cmp = compareIdentifier(aPre[i], bPre[i]);
    if (cmp !== 0) return cmp;
  }
  return 0;
}

function compareIdentifier(x: string | number, y: string | number): number {
  if (x === y) return 0;
  if (typeof x === 'number' && typeof y === 'number') return x - y;
  if (typeof x === 'number') return -1;
  if (typeof y === 'number') return 1;
  return x.localeCompare(y);
}
