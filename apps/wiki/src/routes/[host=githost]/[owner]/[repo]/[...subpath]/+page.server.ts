import { error, redirect } from '@sveltejs/kit';
import { IS_STATIC } from '$lib/data-source';
import { withBase } from '$lib/paths';
import { classifyOpenWikiError, isRemoteAutoCloneAllowed, openRemoteWiki } from '$lib/server/wikis';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params }) => {
  if (IS_STATIC) {
    error(404, 'Not found');
  }

  const repoUrl = `https://${params.host}/${params.owner}/${params.repo}`;
  const subPath = params.subpath?.trim() ? params.subpath.trim() : undefined;

  if (!(await isRemoteAutoCloneAllowed(repoUrl))) {
    error(403, 'Remote repository auto-cloning is disabled by host policy');
  }

  let slug: string;
  try {
    const { wiki } = await openRemoteWiki(repoUrl, subPath);
    slug = wiki.slug;
  } catch (err) {
    const classified = classifyOpenWikiError(err);
    error(classified.status, classified.message);
  }

  redirect(302, withBase(`/${encodeURIComponent(slug)}`));
};
