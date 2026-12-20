import { wikiService } from './api/services';

// api -------------------------------------------------------------------------

export function readPage(wiki: string, slug: string) {
  return wikiService.readPage(wiki, slug);
}
