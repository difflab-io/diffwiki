/**
 * Browser-safe URL base-path and relative path normalization helpers.
 *
 * @module
 */

// api -------------------------------------------------------------------------

/** Normalize a URL prefix so it starts with `/` and ends with `/`. */
export function ensureTrailingSlash(value: string): string {
  const withLead = value.startsWith('/') ? value : `/${value}`;
  return withLead.endsWith('/') ? withLead : `${withLead}/`;
}

/** Prefix `href` with `base` without producing duplicate slashes. */
export function withBasePath(href: string, base: string): string {
  const prefix = base ? base.replace(/\/+$/, '') : '';
  const normalized = href.startsWith('/') ? href : `/${href}`;
  return `${prefix}${normalized}`;
}

/** Remove a leading `base` mount prefix from `pathname`. */
export function stripBasePath(pathname: string, base: string): string {
  const prefix = base ? base.replace(/\/+$/, '') : '';
  if (prefix && (pathname === prefix || pathname.startsWith(`${prefix}/`))) {
    return pathname.slice(prefix.length) || '/';
  }
  return pathname;
}

/**
 * Normalize `candidatePath` using POSIX segment resolution and throw if it
 * escapes `rootDir` (including via `..` traversal segments).
 */
export function assertPathInsideDir(rootDir: string, candidatePath: string): string {
  const normRoot = normalizePosix(rootDir);
  const normCandidate = normalizePosix(candidatePath);
  if (normCandidate === normRoot) return candidatePath;
  const prefix = normRoot === '/' ? '/' : `${normRoot}/`;
  if (!normCandidate.startsWith(prefix)) {
    throw new Error(`Path "${candidatePath}" escapes root directory "${rootDir}"`);
  }
  return candidatePath;
}

// helpers ---------------------------------------------------------------------

function normalizePosix(value: string): string {
  const posix = value.replace(/\\/g, '/');
  const isAbs = posix.startsWith('/');
  const resolved: string[] = [];
  for (const seg of posix.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (resolved.length > 0 && resolved[resolved.length - 1] !== '..') {
        resolved.pop();
      } else if (!isAbs) {
        resolved.push('..');
      }
    } else {
      resolved.push(seg);
    }
  }
  const joined = resolved.join('/');
  return isAbs ? `/${joined}` : joined || '.';
}
