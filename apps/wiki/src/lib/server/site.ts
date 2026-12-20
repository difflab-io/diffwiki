import { wikiService } from './api/services';

// api -------------------------------------------------------------------------

export function getSite() {
  return wikiService.getSite();
}
