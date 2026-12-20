import { json } from '@sveltejs/kit';
import { getLinkGraph } from '$lib/server/graph';
import { withVersionGuard } from '$lib/server/health';

export function GET() {
  return withVersionGuard(async () => json(await getLinkGraph()));
}
