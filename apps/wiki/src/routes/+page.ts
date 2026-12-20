import { loadCollections } from '$lib/data-source';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, parent }) => {
  const parentData = await parent();
  if (parentData.health && !parentData.health.ok) {
    return { collections: [] };
  }
  const collections = await loadCollections(fetch);
  return { collections };
};
