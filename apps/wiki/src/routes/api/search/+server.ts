import { json } from '@sveltejs/kit';
import { withVersionGuard } from '$lib/server/health';
import { runSearch } from '$lib/server/search';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ url }) =>
  withVersionGuard(async () => {
    const q = url.searchParams.get('q') ?? '';
    const collection = url.searchParams.get('c') ?? undefined;
    const engine = url.searchParams.get('engine') ?? undefined;
    const type = url.searchParams.get('type') ?? undefined;
    return json(await runSearch({ q, collection, engine, type }));
  });
