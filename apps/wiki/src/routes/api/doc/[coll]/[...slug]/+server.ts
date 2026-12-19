import { json } from '@sveltejs/kit';
import { readPage } from '$lib/server/doc';
import { withVersionGuard } from '$lib/server/health';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ params }) =>
  withVersionGuard(async () => {
    const page = await readPage(params.coll, params.slug ?? '');
    if (!page) return json({ error: 'Not found' }, { status: 404 });
    return json(page);
  });
