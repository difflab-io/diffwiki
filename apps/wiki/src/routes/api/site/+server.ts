import { json } from '@sveltejs/kit';
import { getSite } from '$lib/server/site';

export async function GET() {
  return json(await getSite());
}
