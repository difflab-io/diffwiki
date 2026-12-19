import { error, redirect } from '@sveltejs/kit';
import { InvalidTargetError, LegacyMigrationRequiredError, WikiSourceNotFoundError } from 'diffwiki-core';
import { IS_STATIC } from '$lib/data-source';
import { withBase } from '$lib/paths';
import { openRemoteWiki } from '$lib/server/wikis';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params }) => {
  if (IS_STATIC) {
    error(404, 'Not found');
  }

  const repoUrl = `https://${params.host}/${params.owner}/${params.repo}`;
  const subPath = params.subpath?.trim() ? params.subpath.trim() : undefined;

  let slug: string;
  try {
    const { wiki } = await openRemoteWiki(repoUrl, subPath);
    slug = wiki.slug;
  } catch (err) {
    if (err instanceof InvalidTargetError) {
      error(400, err.message);
    }
    if (err instanceof WikiSourceNotFoundError) {
      error(422, err.message);
    }
    if (err instanceof LegacyMigrationRequiredError) {
      error(409, err.message);
    }
    const message = err instanceof Error ? err.message : String(err);
    error(500, message);
  }

  redirect(302, withBase(`/${encodeURIComponent(slug)}`));
};
