import { error } from '@sveltejs/kit';
import { loadPage } from '$lib/data-source';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, params }) => {
  const pageData = await loadPage(params.coll, params.slug ?? '', fetch);
  if (!pageData) error(404, 'Page not found');
  return { pageData };
};
