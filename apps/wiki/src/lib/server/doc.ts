import { resolvePage } from 'diffwiki-core';

// api -------------------------------------------------------------------------

export function readPage(wiki: string, slug: string) {
  return resolvePage(wiki, slug);
}
