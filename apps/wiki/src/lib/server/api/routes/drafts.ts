import {
  AmbiguousDraftError,
  DraftConflictError,
  InvalidTargetError,
  WikiNotFoundError,
  WikiReadOnlyError,
  type Audience,
  type DraftSelector,
  type PublishStatus,
} from 'diffwiki-core';
import { Hono, type Context } from 'hono';
import type { DraftService } from '../services';
import type { ActorContext, ApiEnv } from '../types';

// types -----------------------------------------------------------------------

export interface DraftRoutesOptions {
  readonly resolveActor?: (c: Context<ApiEnv>) => Promise<ActorContext | undefined> | ActorContext | undefined;
}

// api -------------------------------------------------------------------------

export function createDraftRoutes(draftService: DraftService, options: DraftRoutesOptions = {}): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();

  app.get('/:wiki', async (c) => {
    if (draftService.isStatic()) {
      return c.json({ error: 'Draft endpoints are disabled in static mode' }, 403);
    }
    const wiki = c.req.param('wiki');
    const rawScope = c.req.query('scope');
    const scope = rawScope === 'personal' || rawScope === 'learning' || rawScope === 'all' ? rawScope : 'all';
    const topic = c.req.query('topic') || undefined;
    const fetch = c.req.query('fetch') === '1' || c.req.query('fetch') === 'true';
    try {
      const actor = await options.resolveActor?.(c);
      const listed = await draftService.list(wiki, { scope, topic, fetch }, actor);
      return c.json(listed);
    } catch (err) {
      return handleDraftError(c, err);
    }
  });

  app.get('/:wiki/*', async (c) => {
    if (draftService.isStatic()) {
      return c.json({ error: 'Draft endpoints are disabled in static mode' }, 403);
    }
    const wiki = c.req.param('wiki');
    const slug = extractDraftTail(c.req.path);
    try {
      const selector = parseQuerySelector(c);
      const actor = await options.resolveActor?.(c);
      const snap = await draftService.readDraft(wiki, slug, selector, actor);
      if (!snap) return c.json({ error: 'Not found' }, 404);
      return c.json(snap);
    } catch (err) {
      return handleDraftError(c, err);
    }
  });

  app.put('/:wiki/*', async (c) => {
    if (draftService.isStatic()) {
      return c.json({ error: 'Draft mutations are disabled in static mode' }, 403);
    }
    const wiki = c.req.param('wiki');
    const slug = extractDraftTail(c.req.path);
    let body: {
      title?: string;
      body?: string;
      tags?: string[];
      audience?: Audience;
      status?: PublishStatus;
      selector?: DraftSelector;
      baseSha?: string;
      message?: string;
    };
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ error: 'Invalid JSON request body' }, 400);
    }
    if (typeof body?.body !== 'string') {
      return c.json({ error: 'Expected string "body" in request payload' }, 400);
    }
    const audience =
      body.audience === 'public' || body.audience === 'private' || body.audience === 'system'
        ? body.audience
        : undefined;
    const status =
      body.status === 'published' || body.status === 'draft' || body.status === 'deprecated' ? body.status : undefined;
    try {
      const actor = await options.resolveActor?.(c);
      const saved = await draftService.saveDraft(
        wiki,
        slug,
        {
          title: body.title,
          body: body.body,
          tags: body.tags,
          audience,
          status,
          selector: body.selector,
          baseSha: body.baseSha,
          message: body.message,
        },
        actor,
      );
      return c.json(saved);
    } catch (err) {
      return handleDraftError(c, err);
    }
  });

  app.delete('/:wiki/*', async (c) => {
    if (draftService.isStatic()) {
      return c.json({ error: 'Draft mutations are disabled in static mode' }, 403);
    }
    const wiki = c.req.param('wiki');
    const slug = extractDraftTail(c.req.path);
    try {
      const selector = parseQuerySelector(c);
      const actor = await options.resolveActor?.(c);
      const discarded = await draftService.discardDraft(wiki, slug, selector, actor);
      return c.json(discarded);
    } catch (err) {
      return handleDraftError(c, err);
    }
  });

  app.post('/:wiki/*', async (c) => {
    if (draftService.isStatic()) {
      return c.json({ error: 'Publish is disabled in static mode' }, 403);
    }
    const wiki = c.req.param('wiki');
    const tail = extractDraftTail(c.req.path);
    if (tail !== 'publish' && !tail.endsWith('/publish')) {
      return c.json({ error: 'Not found' }, 404);
    }
    const slug = tail === 'publish' ? '' : tail.slice(0, -'/publish'.length);
    let payload: { selector?: DraftSelector; message?: string } = {};
    try {
      const text = await c.req.text();
      if (text.trim()) payload = JSON.parse(text) as typeof payload;
    } catch {
      return c.json({ error: 'Invalid JSON request body' }, 400);
    }
    try {
      const actor = await options.resolveActor?.(c);
      const published = await draftService.publishDraft(
        wiki,
        slug,
        { selector: payload.selector, message: payload.message },
        actor,
      );
      return c.json(published);
    } catch (err) {
      return handleDraftError(c, err);
    }
  });

  return app;
}

// helpers ---------------------------------------------------------------------

function extractDraftTail(pathname: string): string {
  const marker = '/api/drafts/';
  const idx = pathname.indexOf(marker);
  if (idx === -1) return '';
  const rest = pathname.slice(idx + marker.length);
  const slash = rest.indexOf('/');
  if (slash === -1) return '';
  return rest
    .slice(slash + 1)
    .split('/')
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .join('/');
}

function parseQuerySelector(c: Context<ApiEnv>): DraftSelector {
  const scope = c.req.query('scope') ?? 'personal';
  if (scope === 'personal') return { scope: 'personal' };
  if (scope === 'learning') {
    const topic = c.req.query('topic')?.trim();
    if (!topic) throw new InvalidTargetError('topic', 'query parameter "topic" is required for scope=learning');
    return { scope: 'learning', topic };
  }
  if (scope === 'pr') {
    const rawPr = c.req.query('pr') ?? '';
    const prNumber = Number.parseInt(rawPr, 10);
    if (!Number.isInteger(prNumber) || prNumber <= 0) {
      throw new InvalidTargetError(rawPr, 'query parameter "pr" must be a positive integer for scope=pr');
    }
    return { scope: 'pr', prNumber };
  }
  if (scope === 'branch') {
    const branch = c.req.query('branch')?.trim();
    if (!branch) throw new InvalidTargetError('branch', 'query parameter "branch" is required for scope=branch');
    return { scope: 'branch', branch };
  }
  throw new InvalidTargetError(scope, 'expected scope=personal|learning|pr|branch');
}

function handleDraftError(c: Context<ApiEnv>, err: unknown): Response {
  if (err instanceof WikiReadOnlyError) {
    return c.json({ error: err.message, code: err.name }, 403);
  }
  if (err instanceof DraftConflictError) {
    return c.json({ error: err.message, code: err.name, expectedSha: err.expectedSha, actualSha: err.actualSha }, 409);
  }
  if (err instanceof AmbiguousDraftError) {
    return c.json({ error: err.message, code: err.name, candidates: err.candidates }, 409);
  }
  if (err instanceof InvalidTargetError) {
    return c.json({ error: err.message, code: err.name }, 400);
  }
  if (err instanceof WikiNotFoundError) {
    return c.json({ error: err.message, code: err.name }, 404);
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (/policy|denied|read-only/i.test(msg)) {
    return c.json({ error: msg }, 403);
  }
  throw err;
}
