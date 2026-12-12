import { resolvePage } from 'diffwiki-core';

// api -------------------------------------------------------------------------

export function readPage(coll: string, slug: string) {
  return resolvePage(coll, slug);
}
