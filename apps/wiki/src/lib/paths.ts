import { base } from '$app/paths';
import { stripBasePath, withBasePath } from '@diffwiki/tsutils/pathx';

// api -------------------------------------------------------------------------

export function withBase(href: string): string {
  return withBasePath(href, base);
}

export function stripBase(pathname: string): string {
  return stripBasePath(pathname, base);
}
