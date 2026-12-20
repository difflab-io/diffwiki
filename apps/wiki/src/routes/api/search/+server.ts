import { json } from '@sveltejs/kit';
import { withVersionGuard } from '$lib/server/health';
import { runSearch } from '$lib/server/search';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ url }) =>
  withVersionGuard(async () => {
    const q = url.searchParams.get('q') ?? '';
    const wiki = url.searchParams.get('w') ?? undefined;
    const prefix = url.searchParams.get('prefix') ?? undefined;
    const engine = url.searchParams.get('engine') ?? undefined;
    const type = url.searchParams.get('type') ?? undefined;
    return json(await runSearch({ q, wiki, prefix, engine, type }));
  });
