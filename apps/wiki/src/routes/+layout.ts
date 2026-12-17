import { loadNavTree, loadSite } from '$lib/data-source';
import type { LayoutLoad } from './$types';

export const load: LayoutLoad = async ({ fetch }) => {
  const [tree, site] = await Promise.all([loadNavTree(fetch), loadSite(fetch)]);
  return { tree, site };
};
