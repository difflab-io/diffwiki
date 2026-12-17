import { json } from '@sveltejs/kit';
import { getSearchModes } from '$lib/server/search';

export async function GET() {
  return json(await getSearchModes());
}
