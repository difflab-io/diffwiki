import { json } from '@sveltejs/kit';
import { InvalidTargetError, LegacyMigrationRequiredError, WikiSourceNotFoundError } from 'diffwiki-core';
import { IS_STATIC } from '$lib/data-source';
import { openRemoteWiki } from '$lib/server/wikis';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request }) => {
  if (IS_STATIC) {
    return json({ error: 'Opening remote Git wikis is disabled in static export mode.' }, { status: 403 });
  }
  let body: { url?: unknown; subPath?: unknown };
  try {
    body = (await request.json()) as { url?: unknown; subPath?: unknown };
  } catch {
    return json({ error: 'Expected JSON body with { url }.' }, { status: 400 });
  }
  const url = typeof body.url === 'string' ? body.url.trim() : '';
  const subPath = typeof body.subPath === 'string' && body.subPath.trim() ? body.subPath.trim() : undefined;
  if (!url) {
    return json({ error: 'Missing required Git URL.' }, { status: 400 });
  }

  try {
    const result = await openRemoteWiki(url, subPath);
    return json(result, { status: 200 });
  } catch (err) {
    if (err instanceof InvalidTargetError) {
      return json({ error: err.message, code: err.name }, { status: 400 });
    }
    if (err instanceof WikiSourceNotFoundError) {
      return json({ error: err.message, code: err.name }, { status: 422 });
    }
    if (err instanceof LegacyMigrationRequiredError) {
      return json({ error: err.message, code: 'LEGACY_MIGRATION_REQUIRED' }, { status: 409 });
    }
    const message = err instanceof Error ? err.message : String(err);
    return json({ error: message }, { status: 500 });
  }
};
