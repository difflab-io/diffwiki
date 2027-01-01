import { InvalidTargetError, WikiNotFoundError } from 'diffwiki-core';
import { Hono } from 'hono';
import type { WikiService } from '../services';
import type { ApiEnv } from '../types';

// api -------------------------------------------------------------------------

export function createDocRoutes(wikiService: WikiService): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();

  app.get('/:wiki', async (c) => {
    const wiki = c.req.param('wiki');
    const page = await wikiService.readPage(wiki, '');
    if (!page) return c.json({ error: 'Not found' }, 404);
    return c.json(page);
  });

  app.get('/:wiki/*', async (c) => {
    const wiki = c.req.param('wiki');
    const tail = extractDocSlug(c.req.path);

    const revMatch = /^(?:(.+)\/)?revisions\/([^/]+)$/.exec(tail);
    if (revMatch) {
      if (wikiService.isStatic()) {
        return c.json({ error: 'Version history is disabled in static mode' }, 403);
      }
      const slug = revMatch[1] ?? '';
      const sha = revMatch[2] ?? '';
      try {
        const snapshot = await wikiService.readPageRevision(wiki, slug, sha);
        if (!snapshot) return c.json({ error: 'Not found' }, 404);
        c.header('cache-control', snapshot.fromLegacyDisk ? 'no-store' : 'public, max-age=31536000, immutable');
        return c.json(snapshot);
      } catch (err) {
        if (err instanceof InvalidTargetError) return c.json({ error: err.message }, 400);
        if (err instanceof WikiNotFoundError) return c.json({ error: err.message }, 404);
        throw err;
      }
    }

    if (tail === 'history' || tail.endsWith('/history')) {
      if (wikiService.isStatic()) {
        return c.json({ error: 'Version history is disabled in static mode' }, 403);
      }
      const slug = tail === 'history' ? '' : tail.slice(0, -'/history'.length);
      const rawLimit = c.req.query('limit');
      const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : undefined;
      const limit = parsedLimit && Number.isFinite(parsedLimit) ? parsedLimit : undefined;
      try {
        const revisions = await wikiService.listPageHistory(wiki, slug, limit);
        return c.json({ revisions });
      } catch (err) {
        if (err instanceof WikiNotFoundError) return c.json({ error: err.message }, 404);
        if (err instanceof InvalidTargetError) return c.json({ error: err.message }, 400);
        throw err;
      }
    }

    if (tail === 'graph' || tail.endsWith('/graph')) {
      const slug = tail === 'graph' ? '' : tail.slice(0, -'/graph'.length);
      return c.json(await wikiService.getLocalGraph(wiki, slug));
    }

    const page = await wikiService.readPage(wiki, tail);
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
