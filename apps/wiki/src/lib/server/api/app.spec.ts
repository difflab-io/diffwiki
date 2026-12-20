import {
  HomeVersionTooNewError,
  InvalidTargetError,
  LegacyMigrationRequiredError,
  WikiNotFoundError,
  type LinkGraph,
  type PageData,
  type SiteConfig,
  type WikiInfo,
  type WikiTree,
} from 'diffwiki-core';
import { describe, expect, it, vi } from 'vitest';
import type { AppHealthResponse } from '../health';
import type { ArticleChange } from '../watch';
import { createApiApp } from './app';
import type { ApiDeps } from './types';

function makeHealth(overrides: Partial<AppHealthResponse> = {}): AppHealthResponse {
  return {
    ok: true,
    version: '0.24.0',
    home: '/tmp/diffwiki-home',
    status: {
      state: 'current',
      detectedVersion: '0.24.0',
      targetVersion: '0.24.0',
      pendingMigrations: [],
      legacySignals: [],
    },
    ...overrides,
  };
}

function makeWikiInfo(slug = 'notes'): WikiInfo {
  return {
    slug,
    title: 'Notes',
    path: '/tmp/notes',
    repoRoot: '/tmp/notes',
    subPath: '',
    source: { kind: 'local' },
    managed: false,
    writable: true,
    writableCheckedAt: '2026-12-20T00:00:00.000Z',
    audience: 'public',
  };
}

function makeDocPage(wiki: string, slug: string): PageData {
  return {
    kind: 'doc',
    wiki,
    slug,
    title: `${wiki}:${slug || 'index'}`,
    tags: ['test'],
    html: '<p>ok</p>',
    toc: [],
    path: `/${wiki}${slug ? `/${slug}` : ''}`,
    graph: { focus: `${wiki}/${slug}`, nodes: [], edges: [] },
  };
}

function makeDeps(overrides: Partial<ApiDeps> = {}): Partial<ApiDeps> {
  return {
    isStatic: () => false,
    getAppHealth: vi.fn(async () => makeHealth()),
    getWikis: vi.fn(async () => [makeWikiInfo()]),
    getNavTree: vi.fn(async (): Promise<WikiTree[]> => []),
    openRemoteWiki: vi.fn(async () => ({ wiki: makeWikiInfo('remote-kb'), created: true })),
    refreshSingleWiki: vi.fn(async (slug) => makeWikiInfo(slug)),
    readPage: vi.fn(async (wiki, slug): Promise<PageData | null> => makeDocPage(wiki, slug)),
    getLinkGraph: vi.fn(async (): Promise<LinkGraph> => ({ nodes: [], edges: [] })),
    runSearch: vi.fn(async ({ q }) => ({ q, results: [], tookMs: 1, engine: 'native' })),
    getSearchModes: vi.fn(async () => ({
      modes: [{ engine: 'native' as const, type: 'basic', label: 'native · bm25', available: true }],
      default: { engine: 'native' as const, type: 'basic' },
    })),
    getSite: vi.fn(async (): Promise<SiteConfig> => ({ repo: 'https://github.com/difflab-io/diffwiki' })),
    subscribeWatch: vi.fn(() => () => {}),
    watchHeartbeatMs: 60_000,
    ...overrides,
  };
}

describe('given the Hono /api/* application', () => {
  it('when requesting /api/health, /api/wikis, /api/nav-tree, /api/graph, /api/site, and /api/search-modes, then each returns JSON 200', async () => {
    // Arrange
    const app = createApiApp(makeDeps());

    // Act
    const [health, wikis, navTree, graph, site, modes] = await Promise.all([
      app.request('/api/health'),
      app.request('/api/wikis'),
      app.request('/api/nav-tree'),
      app.request('/api/graph'),
      app.request('/api/site'),
      app.request('/api/search-modes'),
    ]);

    // Assert
    expect(health.status).toBe(200);
    expect((await health.json()).ok).toBe(true);
    expect(wikis.status).toBe(200);
    expect((await wikis.json())[0].slug).toBe('notes');
    expect(navTree.status).toBe(200);
    expect(graph.status).toBe(200);
    expect(site.status).toBe(200);
    expect(modes.status).toBe(200);
  });

  it('when requesting /api/doc/:wiki with empty or nested slugs, then readPage receives decoded wiki and slug and 404s when missing', async () => {
    // Arrange
    const readPage = vi.fn(async (wiki: string, slug: string): Promise<PageData | null> => {
      if (slug === 'missing') return null;
      return makeDocPage(wiki, slug);
    });
    const app = createApiApp(makeDeps({ readPage }));

    // Act
    const rootRes = await app.request('/api/doc/notes');
    const nestedRes = await app.request('/api/doc/notes/guides/getting%20started');
    const missingRes = await app.request('/api/doc/notes/missing');

    // Assert
    expect(rootRes.status).toBe(200);
    expect(readPage).toHaveBeenCalledWith('notes', '');
    expect(nestedRes.status).toBe(200);
    expect(readPage).toHaveBeenCalledWith('notes', 'guides/getting started');
    expect(missingRes.status).toBe(404);
    expect(await missingRes.json()).toEqual({ error: 'Not found' });
  });

  it('when querying /api/search with parameters, then q, w, prefix, engine, and type are forwarded to runSearch', async () => {
    // Arrange
    const runSearch = vi.fn(async ({ q }) => ({ q, results: [], tookMs: 2, engine: 'ripgrep' }));
    const app = createApiApp(makeDeps({ runSearch }));

    // Act
    const res = await app.request('/api/search?q=hono&w=notes&prefix=guides&engine=ripgrep&type=fuzzy');

    // Assert
    expect(res.status).toBe(200);
    expect(runSearch).toHaveBeenCalledWith({
      q: 'hono',
      wiki: 'notes',
      prefix: 'guides',
      engine: 'ripgrep',
      type: 'fuzzy',
    });
  });

  it('when posting to /api/wikis/open and /api/wikis/:slug/refresh, then validation, static-mode 403, and domain error codes are preserved', async () => {
    // Arrange
    const openRemoteWiki = vi.fn(async (url: string) => {
      if (url === 'bad') throw new InvalidTargetError('bad', 'expected a Git URL');
      return { wiki: makeWikiInfo('remote-kb'), created: true };
    });
    const refreshSingleWiki = vi.fn(async (slug: string) => {
      if (slug === 'unknown') throw new WikiNotFoundError(slug);
      return makeWikiInfo(slug);
    });
    const dynamicApp = createApiApp(makeDeps({ openRemoteWiki, refreshSingleWiki }));
    const staticApp = createApiApp(makeDeps({ isStatic: () => true }));

    // Act
    const okOpen = await dynamicApp.request('/api/wikis/open', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'https://github.com/org/repo', subPath: 'docs' }),
    });
    const badJson = await dynamicApp.request('/api/wikis/open', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{invalid',
    });
    const badTarget = await dynamicApp.request('/api/wikis/open', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'bad' }),
    });
    const staticOpen = await staticApp.request('/api/wikis/open', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'https://github.com/org/repo' }),
    });
    const missingRefresh = await dynamicApp.request('/api/wikis/unknown/refresh', { method: 'POST' });
    const staticRefresh = await staticApp.request('/api/wikis/notes/refresh', { method: 'POST' });

    // Assert
    expect(okOpen.status).toBe(200);
    expect(openRemoteWiki).toHaveBeenCalledWith('https://github.com/org/repo', 'docs');
    expect(badJson.status).toBe(400);
    expect(badTarget.status).toBe(400);
    expect(staticOpen.status).toBe(403);
    expect(missingRefresh.status).toBe(404);
    expect(staticRefresh.status).toBe(403);
  });

  it('when a route throws LegacyMigrationRequiredError or HomeVersionTooNewError, then the error middleware returns structured HTTP 503', async () => {
    // Arrange
    const legacyHealth = makeHealth({
      ok: false,
      status: {
        state: 'migration-required',
        detectedVersion: '0.19.0',
        targetVersion: '0.24.0',
        pendingMigrations: ['0.24.0-wikis'],
        legacySignals: ['registry.json'],
      },
    });
    const migrationApp = createApiApp(
      makeDeps({
        getAppHealth: vi.fn(async () => legacyHealth),
        getWikis: vi.fn(async () => {
          throw new LegacyMigrationRequiredError('0.19.0', '0.24.0', ['registry.json']);
        }),
      }),
    );
    const tooNewApp = createApiApp(
      makeDeps({
        getAppHealth: vi.fn(async () => legacyHealth),
        getLinkGraph: vi.fn(async () => {
          throw new HomeVersionTooNewError('0.99.0', '0.24.0');
        }),
      }),
    );

    // Act
    const migRes = await migrationApp.request('/api/wikis');
    const newRes = await tooNewApp.request('/api/graph');

    // Assert
    expect(migRes.status).toBe(503);
    const migBody = await migRes.json();
    expect(migBody.error).toBe('LegacyMigrationRequiredError');
    expect(migBody.command).toBe('diffwiki migrate');
    expect(migBody.status.state).toBe('migration-required');

    expect(newRes.status).toBe(503);
    const newBody = await newRes.json();
    expect(newBody.error).toBe('HomeVersionTooNewError');
    expect(newBody.command).toBe('diffwiki update');
  });

  it('when connecting to /api/watch, then it emits SSE connected preamble, forwards article change events, and cleans up on abort', async () => {
    // Arrange
    let listener: ((change: ArticleChange) => void) | undefined;
    const unsub = vi.fn();
    const app = createApiApp(
      makeDeps({
        subscribeWatch: (fn) => {
          listener = fn;
          return unsub;
        },
      }),
    );
    const controller = new AbortController();

    // Act
    const res = await app.request('/api/watch', { signal: controller.signal });
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    const first = decoder.decode((await reader.read()).value);
    listener?.({ wiki: 'notes', slug: 'intro', type: 'change' });
    const second = decoder.decode((await reader.read()).value);
    controller.abort();
    await reader.cancel();

    // Assert
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    expect(first).toBe(': connected\n\n');
    expect(second).toBe('data: {"wiki":"notes","slug":"intro","type":"change"}\n\n');
    expect(unsub).toHaveBeenCalledTimes(1);
  });
});
