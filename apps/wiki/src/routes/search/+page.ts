import { loadSearch, loadSearchModes, loadWikis } from '$lib/data-source';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, url }) => {
  const q = url.searchParams.get('q') ?? '';
  const w = url.searchParams.get('w') ?? undefined;
  const prefix = url.searchParams.get('prefix') ?? undefined;
  const engine = url.searchParams.get('engine') ?? undefined;
  const type = url.searchParams.get('type') ?? undefined;
  const [search, wikisResult, searchModes] = await Promise.all([
    loadSearch({ q, w, prefix, engine, type }, fetch),
    loadWikis(fetch),
    loadSearchModes(fetch),
  ]);
  return { search, wikis: wikisResult.wikis, modes: searchModes.modes, defaultMode: searchModes.default };
};
