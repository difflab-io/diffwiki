import { error, redirect } from '@sveltejs/kit';
import { IS_STATIC } from '$lib/data-source';
import { withBase } from '$lib/paths';
import { classifyOpenWikiError, openRemoteWiki } from '$lib/server/wikis';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url }) => {
  if (IS_STATIC) {
    error(404, 'Not found');
  }

  const targetUrl = url.searchParams.get('url')?.trim() ?? '';
  const subPath = url.searchParams.get('path')?.trim() || undefined;
  if (!targetUrl) {
    error(400, 'Missing required "url" query parameter.');
  }

  let slug: string;
  try {
    const { wiki } = await openRemoteWiki(targetUrl, subPath);
    slug = wiki.slug;
  } catch (err) {
    const classified = classifyOpenWikiError(err);
    error(classified.status, classified.message);
  }

  redirect(302, withBase(`/${encodeURIComponent(slug)}`));
};
