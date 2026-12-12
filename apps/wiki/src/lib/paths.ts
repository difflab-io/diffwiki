import { base } from '$app/paths';

// api -------------------------------------------------------------------------

export function withBase(href: string): string {
  const prefix = base ? base.replace(/\/+$/, '') : '';
  const normalized = href.startsWith('/') ? href : `/${href}`;
  return `${prefix}${normalized}`;
}

export function stripBase(pathname: string): string {
  const prefix = base ? base.replace(/\/+$/, '') : '';
  if (prefix && (pathname === prefix || pathname.startsWith(`${prefix}/`))) {
    return pathname.slice(prefix.length) || '/';
  }
  return pathname;
}
