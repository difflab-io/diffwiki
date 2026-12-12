import { loadCollections } from '$lib/data-source';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch }) => {
  const collections = await loadCollections(fetch);
  return { collections };
};
