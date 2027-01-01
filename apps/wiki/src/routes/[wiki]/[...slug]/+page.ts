import { error } from '@sveltejs/kit';
import { IS_STATIC, loadPage } from '$lib/data-source';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, params }) => {
  const slug = params.slug ?? '';
  const pageData = await loadPage(params.wiki, slug, fetch);
  if (pageData) return { pageData, metaRoute: false };

  if (!IS_STATIC && (slug === 'meta' || slug.endsWith('/meta'))) {
    const baseSlug = slug === 'meta' ? '' : slug.slice(0, -'/meta'.length);
    const doc = await loadPage(params.wiki, baseSlug, fetch);
    if (doc?.kind === 'doc') return { pageData: doc, metaRoute: true };
  }

  error(404, 'Page not found');
};
