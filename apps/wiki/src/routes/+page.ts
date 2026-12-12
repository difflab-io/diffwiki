import { loadCollections, loadSite } from '$lib/data-source';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch }) => {
  const [collections, site] = await Promise.all([loadCollections(fetch), loadSite(fetch)]);
  return { collections, site };
};
