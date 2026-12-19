import { json } from '@sveltejs/kit';
import { getCollections } from '$lib/server/collections';
import { withVersionGuard } from '$lib/server/health';

export function GET() {
  return withVersionGuard(async () => json(await getCollections()));
}
