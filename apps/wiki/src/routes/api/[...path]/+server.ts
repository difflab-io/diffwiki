import { apiApp } from '$lib/server/api/app';
import type { RequestHandler } from './$types';

// api -------------------------------------------------------------------------

const handleApi: RequestHandler = ({ request }) => apiApp.fetch(request);

export const GET = handleApi;
export const POST = handleApi;
export const PUT = handleApi;
export const PATCH = handleApi;
export const DELETE = handleApi;
export const OPTIONS = handleApi;
