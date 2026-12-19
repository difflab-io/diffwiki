import { loadWikis } from '$lib/data-source';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, parent }) => {
  const parentData = await parent();
  if (parentData.health && !parentData.health.ok) {
    return { wikis: [], migrationRequired: undefined };
  }
  const { wikis, migrationRequired } = await loadWikis(fetch);
  return { wikis, migrationRequired };
};
