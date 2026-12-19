import { json } from '@sveltejs/kit';
import { withVersionGuard } from '$lib/server/health';
import { getWikis } from '$lib/server/wikis';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => withVersionGuard(async () => json(await getWikis()));
