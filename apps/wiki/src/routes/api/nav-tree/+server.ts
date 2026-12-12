import { json } from '@sveltejs/kit';
import { getNavTree } from '$lib/server/collections';

export async function GET() {
  return json(await getNavTree());
}
