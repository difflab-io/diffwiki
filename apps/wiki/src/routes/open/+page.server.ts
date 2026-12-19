import { error, redirect } from '@sveltejs/kit';
import { InvalidTargetError, LegacyMigrationRequiredError, WikiSourceNotFoundError } from 'diffwiki-core';
import { IS_STATIC } from '$lib/data-source';
import { withBase } from '$lib/paths';
import { openRemoteWiki } from '$lib/server/wikis';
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
