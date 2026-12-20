import { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { WikiService } from '../services';
import type { ApiEnv } from '../types';

// api -------------------------------------------------------------------------

export function createWikisRoutes(wikiService: WikiService): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();

  app.get('/', async (c) => c.json(await wikiService.listWikis()));

  app.post('/open', async (c) => {
    if (wikiService.isStatic()) {
      return c.json({ error: 'Opening remote Git wikis is disabled in static export mode.' }, 403);
    }
    const parsed = await parseOpenBody(c.req.raw);
    if (!parsed.ok) {
      return c.json({ error: parsed.error }, 400);
    }
    try {
      const result = await wikiService.openRemoteWiki(parsed.url, parsed.subPath);
      return c.json(result, 200);
    } catch (err) {
      const classified = wikiService.classifyOpenWikiError(err);
      return c.json(
        { error: classified.message, ...(classified.code ? { code: classified.code } : {}) },
        classified.status as ContentfulStatusCode,
      );
    }
  });

  app.post('/:slug/refresh', async (c) => {
    if (wikiService.isStatic()) {
      return c.json({ error: 'Refreshing wikis is disabled in static export mode.' }, 403);
    }
    const slug = c.req.param('slug');
    return c.json(await wikiService.refreshWiki(slug));
  });

  return app;
}

// helpers ---------------------------------------------------------------------

async function parseOpenBody(
  request: Request,
): Promise<{ ok: true; url: string; subPath?: string } | { ok: false; error: string }> {
  let body: { url?: unknown; subPath?: unknown };
  try {
    body = (await request.json()) as { url?: unknown; subPath?: unknown };
  } catch {
    return { ok: false, error: 'Expected JSON body with { url }.' };
  }
  const url = typeof body.url === 'string' ? body.url.trim() : '';
  const subPath = typeof body.subPath === 'string' && body.subPath.trim() ? body.subPath.trim() : undefined;
  if (!url) {
    return { ok: false, error: 'Missing required Git URL.' };
  }
  return { ok: true, url, subPath };
}
