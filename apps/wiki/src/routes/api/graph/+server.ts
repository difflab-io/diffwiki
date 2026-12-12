import { json } from '@sveltejs/kit';
import { getLinkGraph } from '$lib/server/graph';

export async function GET() {
  return json(await getLinkGraph());
}
