import { loadCollections, loadSearch, loadSearchModes } from '$lib/data-source';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, url }) => {
  const q = url.searchParams.get('q') ?? '';
  const c = url.searchParams.get('c') ?? undefined;
  const engine = url.searchParams.get('engine') ?? undefined;
  const type = url.searchParams.get('type') ?? undefined;
  const [search, collections, searchModes] = await Promise.all([
    loadSearch({ q, c, engine, type }, fetch),
    loadCollections(fetch),
    loadSearchModes(fetch),
  ]);
  return { search, collections, modes: searchModes.modes, defaultMode: searchModes.default };
};
