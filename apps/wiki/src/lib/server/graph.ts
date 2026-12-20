import { wikiService } from './api/services';

// api -------------------------------------------------------------------------

export function getLinkGraph() {
  return wikiService.getLinkGraph();
}
