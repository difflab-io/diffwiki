import { Hono } from 'hono';
import type { ApiDeps, ApiEnv } from '../types';

// api -------------------------------------------------------------------------

export function createDocRoutes(deps: Pick<ApiDeps, 'readPage'>): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();

  app.get('/:wiki', async (c) => {
    const wiki = c.req.param('wiki');
    const page = await deps.readPage(wiki, '');
    if (!page) return c.json({ error: 'Not found' }, 404);
    return c.json(page);
  });

  app.get('/:wiki/*', async (c) => {
    const wiki = c.req.param('wiki');
    const slug = extractDocSlug(c.req.path);
    const page = await deps.readPage(wiki, slug);
    if (!page) return c.json({ error: 'Not found' }, 404);
    return c.json(page);
  });

  return app;
}

// helpers ---------------------------------------------------------------------

function extractDocSlug(pathname: string): string {
  // pathname matches `/api/doc/<wiki>/<...slug>`
  const marker = '/api/doc/';
  const idx = pathname.indexOf(marker);
  if (idx === -1) return '';
  const rest = pathname.slice(idx + marker.length);
  const slash = rest.indexOf('/');
  if (slash === -1) return '';
  return rest
    .slice(slash + 1)
    .split('/')
    .map((segment) => decodeSegment(segment))
    .join('/');
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
