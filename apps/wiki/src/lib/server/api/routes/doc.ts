import { InvalidTargetError, WikiNotFoundError, type DraftSelector } from 'diffwiki-core';
import { Hono, type Context } from 'hono';
import type { DraftService, WikiService } from '../services';
import type { ActorContext, ApiEnv } from '../types';

// types -----------------------------------------------------------------------

export interface DocRoutesOptions {
  readonly draftService?: DraftService;
  readonly resolveActor?: (c: Context<ApiEnv>) => Promise<ActorContext | undefined> | ActorContext | undefined;
}

// api -------------------------------------------------------------------------

export function createDocRoutes(wikiService: WikiService, options: DocRoutesOptions = {}): Hono<ApiEnv> {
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
      return handleRevisionRoute(c, wikiService, wiki, revMatch[1] ?? '', revMatch[2] ?? '');
    }

    if (tail === 'history' || tail.endsWith('/history')) {
      const slug = tail === 'history' ? '' : tail.slice(0, -'/history'.length);
      return handleHistoryRoute(c, wikiService, wiki, slug);
    }

    const artifactMatch = /^(?:(.+)\/)?meta\/artifacts\/(.+)$/.exec(tail);
    if (artifactMatch) {
      return handleMetaArtifactRoute(c, wikiService, options, wiki, artifactMatch[1] ?? '', artifactMatch[2] ?? '');
    }

    if (tail === 'meta' || tail.endsWith('/meta')) {
      const slug = tail === 'meta' ? '' : tail.slice(0, -'/meta'.length);
      return handleMetaRoute(c, wikiService, options, wiki, slug);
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

function immutableCacheHeader(isDiskBacked: boolean): string {
  if (isDiskBacked || process.env.NODE_ENV === 'development') return 'no-store';
  return 'public, max-age=31536000, immutable';
}

async function handleRevisionRoute(
  c: Context<ApiEnv>,
  wikiService: WikiService,
  wiki: string,
  slug: string,
  sha: string,
) {
  if (wikiService.isStatic()) {
    return c.json({ error: 'Version history is disabled in static mode' }, 403);
  }
  try {
    const snapshot = await wikiService.readPageRevision(wiki, slug, sha);
    if (!snapshot) return c.json({ error: 'Not found' }, 404);
    c.header('cache-control', immutableCacheHeader(Boolean(snapshot.fromLegacyDisk)));
    return c.json(snapshot);
  } catch (err) {
    if (err instanceof InvalidTargetError) return c.json({ error: err.message }, 400);
    if (err instanceof WikiNotFoundError) return c.json({ error: err.message }, 404);
    throw err;
  }
}

async function handleHistoryRoute(c: Context<ApiEnv>, wikiService: WikiService, wiki: string, slug: string) {
  if (wikiService.isStatic()) {
    return c.json({ error: 'Version history is disabled in static mode' }, 403);
  }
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

async function handleMetaRoute(
  c: Context<ApiEnv>,
  wikiService: WikiService,
  options: DocRoutesOptions,
  wiki: string,
  slug: string,
) {
  if (wikiService.isStatic()) {
    return c.json({ error: 'Provenance metadata is disabled in static mode' }, 403);
  }
  try {
    const rev = c.req.query('rev')?.trim();
    if (rev) {
      const snapshot = await wikiService.readPageRevision(wiki, slug, rev);
      if (!snapshot) return c.json({ error: 'Not found' }, 404);
      c.header('cache-control', immutableCacheHeader(Boolean(snapshot.fromLegacyDisk)));
      return c.json({ records: snapshot.metaRecords, ref: snapshot.revision.shortSha });
    }

    const selector = parseMetaDraftSelector(c);
    if (selector && options.draftService) {
      const actor = await options.resolveActor?.(c);
      const artifactQuery = buildMetaArtifactQuery(c);
      const res = await options.draftService.readDraftMeta(wiki, slug, selector, actor, artifactQuery);
      c.header('cache-control', 'no-store');
      return c.json(res);
    }

    const res = await wikiService.readPageMeta(wiki, slug, { allowDiskFallback: true });
    c.header('cache-control', 'no-store');
    return c.json(res);
  } catch (err) {
    if (err instanceof WikiNotFoundError) return c.json({ error: err.message }, 404);
    if (err instanceof InvalidTargetError) return c.json({ error: err.message }, 400);
    throw err;
  }
}

async function handleMetaArtifactRoute(
  c: Context<ApiEnv>,
  wikiService: WikiService,
  options: DocRoutesOptions,
  wiki: string,
  slug: string,
  artifactPath: string,
) {
  if (wikiService.isStatic()) {
    return c.json({ error: 'Provenance artifacts are disabled in static mode' }, 403);
  }
  try {
    const rev = c.req.query('rev')?.trim();
    const selector = rev ? null : parseMetaDraftSelector(c);
    const artifact =
      selector && options.draftService
        ? await options.draftService.readDraftMetaArtifact(
            wiki,
            slug,
            artifactPath,
            selector,
            await options.resolveActor?.(c),
          )
        : await wikiService.readPageMetaArtifact(wiki, slug, artifactPath, {
            ...(rev ? { ref: rev } : {}),
            allowDiskFallback: !rev,
          });
    if (!artifact) return c.json({ error: 'Not found' }, 404);
    const cacheControl = rev ? immutableCacheHeader(Boolean(artifact.fromDisk)) : 'no-store';
    const body = new Uint8Array(artifact.bytes.byteLength);
    body.set(artifact.bytes);
    return new Response(body, {
      status: 200,
      headers: {
        'content-type': artifact.contentType,
        'cache-control': cacheControl,
        'x-content-type-options': 'nosniff',
      },
    });
  } catch (err) {
    if (err instanceof WikiNotFoundError) return c.json({ error: err.message }, 404);
    if (err instanceof InvalidTargetError) return c.json({ error: err.message }, 400);
    throw err;
  }
}

function buildMetaArtifactQuery(c: Context<ApiEnv>): string | undefined {
  const params = new URLSearchParams();
  for (const key of ['rev', 'draft', 'pr', 'branch']) {
    const val = c.req.query(key)?.trim();
    if (val) params.set(key, val);
  }
  const qs = params.toString();
  return qs ? `?${qs}` : undefined;
}

function parseMetaDraftSelector(c: Context<ApiEnv>): DraftSelector | null {
  const pr = c.req.query('pr');
  if (pr) {
    const prNumber = Number.parseInt(pr, 10);
    if (Number.isInteger(prNumber) && prNumber > 0) return { scope: 'pr', prNumber };
  }
  const branch = c.req.query('branch')?.trim();
  if (branch) return { scope: 'branch', branch };
  const draft = c.req.query('draft')?.trim();
  if (!draft) return null;
  if (draft === 'personal') return { scope: 'personal' };
  if (draft.startsWith('learning:')) {
    const topic = draft.slice('learning:'.length).trim();
    if (topic) return { scope: 'learning', topic };
  }
  return null;
}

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
