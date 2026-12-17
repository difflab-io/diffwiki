import { json } from '@sveltejs/kit';
import { getCollections } from '$lib/server/collections';

export async function GET() {
  return json(await getCollections());
}
