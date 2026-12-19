import { loadHealth, loadNavTree, loadSite } from '$lib/data-source';
import type { LayoutLoad } from './$types';

export const load: LayoutLoad = async ({ fetch }) => {
  const health = await loadHealth(fetch);
  if (health && !health.ok) {
    return { tree: [], site: {}, health };
  }
  const [tree, site] = await Promise.all([loadNavTree(fetch), loadSite(fetch)]);
  return { tree, site, health };
};
