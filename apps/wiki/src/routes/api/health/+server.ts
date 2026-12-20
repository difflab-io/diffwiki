import { json } from '@sveltejs/kit';
import { getAppHealth } from '$lib/server/health';

export async function GET() {
  return json(await getAppHealth());
}
