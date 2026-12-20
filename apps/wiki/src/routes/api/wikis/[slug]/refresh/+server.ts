import { json } from '@sveltejs/kit';
import { WikiNotFoundError } from 'diffwiki-core';
import { IS_STATIC } from '$lib/data-source';
import { refreshSingleWiki } from '$lib/server/wikis';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ params }) => {
  if (IS_STATIC) {
    return json({ error: 'Refreshing wikis is disabled in static export mode.' }, { status: 403 });
  }
  try {
    return json(await refreshSingleWiki(params.slug));
  } catch (err) {
    if (err instanceof WikiNotFoundError) {
      return json({ error: err.message }, { status: 404 });
    }
    const message = err instanceof Error ? err.message : String(err);
    return json({ error: message }, { status: 500 });
  }
};
