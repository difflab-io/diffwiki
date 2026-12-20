import { createLibLogger } from '@diffwiki/tsutils/logx';
import { configureSync, resetSync, type LogRecord } from '@logtape/logtape';
import {
  HomeVersionTooNewError,
  InvalidTargetError,
  LegacyMigrationRequiredError,
  WikiNotFoundError,
  type HomeVersionStatus,
  type LinkGraph,
  type PageData,
  type SiteConfig,
  type WikiEntry,
  type WikiInfo,
  type WikiTree,
} from 'diffwiki-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ArticleChange } from '../watch';
import { createApiApp } from './app';
import {
  createHealthService,
  createSearchService,
  createWikiService,
  type HealthServiceDeps,
  type SearchServiceDeps,
  type WikiServiceDeps,
} from './services';

function makeStatus(overrides: Partial<HomeVersionStatus> = {}): HomeVersionStatus {
  return {
    state: 'current',
    detectedVersion: '0.24.0',
    targetVersion: '0.24.0',
    pendingMigrations: [],
    legacySignals: [],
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

function makeWikiEntry(slug = 'remote-kb'): WikiEntry {
  return {
    id: `wiki-${slug}`,
    createdAt: '2026-12-20T00:00:00.000Z',
    ...makeWikiInfo(slug),
    managed: true,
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

function makeHealthDeps(overrides: Partial<HealthServiceDeps> = {}): Partial<HealthServiceDeps> {
  return {
    version: '0.24.0',
    resolveHome: () => '/tmp/diffwiki-home',
    resolveTargetVersion: (version = '0.24.0') => version,
    detectHomeVersionStatus: vi.fn(async () => makeStatus()),
    ...overrides,
  };
}

function makeWikiDeps(overrides: Partial<WikiServiceDeps> = {}): Partial<WikiServiceDeps> {
  return {
    isStatic: () => false,
    showSystemEnabled: vi.fn(async () => false),
    buildWikis: vi.fn(async () => [makeWikiInfo()]),
    buildNavTree: vi.fn(async (): Promise<WikiTree[]> => []),
    openWikiByUrl: vi.fn(async () => ({ wiki: makeWikiEntry('remote-kb'), created: true })),
    refreshWiki: vi.fn(async (slug?: string) => [makeWikiEntry(slug ?? 'notes')]),
    invalidateLinkGraph: vi.fn(),
    resolvePage: vi.fn(async (wiki, slug): Promise<PageData | null> => makeDocPage(wiki, slug)),
    buildLinkGraph: vi.fn(async (): Promise<LinkGraph> => ({ nodes: [], edges: [] })),
    buildSiteConfig: vi.fn(async (): Promise<SiteConfig> => ({ repo: 'https://github.com/difflab-io/diffwiki' })),
    subscribeWatch: vi.fn(() => () => {}),
    ...overrides,
  };
}

function makeSearchDeps(overrides: Partial<SearchServiceDeps> = {}): Partial<SearchServiceDeps> {
  let tick = 100;
  return {
    showSystemEnabled: vi.fn(async () => false),
    listWikis: vi.fn(async () => [makeWikiEntry('notes')]),
    search: vi.fn(async () => ({ hits: [], engine: 'native' as const, fellBackToNative: false })),
    listSearchModes: vi.fn(async () => [
      { engine: 'native' as const, type: 'basic', label: 'native · bm25', available: true },
    ]),
    resolveDefaultSearchMode: vi.fn(async () => ({ engine: 'native' as const, type: 'basic' })),
    now: () => (tick += 5),
    ...overrides,
  };
}

function makeTestApp(
  opts: {
    health?: Partial<HealthServiceDeps>;
    wiki?: Partial<WikiServiceDeps>;
    search?: Partial<SearchServiceDeps>;
    watchHeartbeatMs?: number;
  } = {},
) {
  return createApiApp({
    healthService: createHealthService({ deps: makeHealthDeps(opts.health) }),
    wikiService: createWikiService({ deps: makeWikiDeps(opts.wiki) }),
    searchService: createSearchService({ deps: makeSearchDeps(opts.search) }),
    watchHeartbeatMs: opts.watchHeartbeatMs ?? 60_000,
  });
}

describe('given the Hono /api/* application', () => {
  afterEach(() => {
    resetSync();
    vi.restoreAllMocks();
  });

  it('when requesting /api/health, /api/wikis, /api/nav-tree, /api/graph, /api/site, and /api/search-modes, then each returns JSON 200', async () => {
    // Arrange
    const app = makeTestApp();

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

  it('when requesting /api/doc/:wiki with empty or nested slugs, then resolvePage receives decoded wiki and slug and 404s when missing', async () => {
    // Arrange
    const resolvePage = vi.fn(async (wiki: string, slug: string): Promise<PageData | null> => {
      if (slug === 'missing') return null;
      return makeDocPage(wiki, slug);
    });
    const app = makeTestApp({ wiki: { resolvePage } });

    // Act
    const rootRes = await app.request('/api/doc/notes');
    const nestedRes = await app.request('/api/doc/notes/guides/getting%20started');
    const missingRes = await app.request('/api/doc/notes/missing');

    // Assert
    expect(rootRes.status).toBe(200);
    expect(resolvePage).toHaveBeenCalledWith('notes', '');
    expect(nestedRes.status).toBe(200);
    expect(resolvePage).toHaveBeenCalledWith('notes', 'guides/getting started');
    expect(missingRes.status).toBe(404);
    expect(await missingRes.json()).toEqual({ error: 'Not found' });
  });

  it('when querying /api/search with parameters, then q, w, prefix, engine, and type are forwarded to SearchService', async () => {
    // Arrange
    const search = vi.fn(async () => ({ hits: [], engine: 'ripgrep' as const, fellBackToNative: false }));
    const app = makeTestApp({ search: { search } });

    // Act
    const res = await app.request('/api/search?q=hono&w=notes&prefix=guides&engine=ripgrep&type=fuzzy');

    // Assert
    expect(res.status).toBe(200);
    expect(search).toHaveBeenCalledWith('hono', {
      wiki: 'notes',
      prefix: 'guides',
      engine: 'ripgrep',
      type: 'fuzzy',
      showSystem: false,
    });
  });

  it('when posting to /api/wikis/open and /api/wikis/:slug/refresh, then validation, static-mode 403, graph invalidation, and domain error codes are preserved', async () => {
    // Arrange
    const invalidateLinkGraph = vi.fn();
    const openWikiByUrl = vi.fn(async ({ url }: { url: string; subPath?: string }) => {
      if (url === 'bad') throw new InvalidTargetError('bad', 'expected a Git URL');
      return { wiki: makeWikiEntry('remote-kb'), created: true };
    });
    const refreshWiki = vi.fn(async (slug?: string) => {
      if (slug === 'unknown') throw new WikiNotFoundError(slug);
      return [makeWikiEntry(slug ?? 'notes')];
    });
    const dynamicApp = makeTestApp({
      wiki: {
        openWikiByUrl,
        refreshWiki,
        invalidateLinkGraph,
        buildWikis: vi.fn(async () => [makeWikiInfo('notes'), makeWikiInfo('remote-kb')]),
      },
    });
    const staticApp = makeTestApp({ wiki: { isStatic: () => true } });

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
    expect(openWikiByUrl).toHaveBeenCalledWith({ url: 'https://github.com/org/repo', subPath: 'docs' });
    expect(invalidateLinkGraph).toHaveBeenCalledTimes(1);
    expect(badJson.status).toBe(400);
    expect(badTarget.status).toBe(400);
    expect(staticOpen.status).toBe(403);
    expect(missingRefresh.status).toBe(404);
    expect(staticRefresh.status).toBe(403);
  });

  it('when a route throws LegacyMigrationRequiredError or HomeVersionTooNewError, then the error middleware returns structured HTTP 503', async () => {
    // Arrange
    const legacyStatus = makeStatus({
      state: 'migration-required',
      detectedVersion: '0.19.0',
      pendingMigrations: ['0.24.0-wikis'],
      legacySignals: ['registry.json'],
    });
    const migrationApp = makeTestApp({
      health: { detectHomeVersionStatus: vi.fn(async () => legacyStatus) },
      wiki: {
        buildWikis: vi.fn(async () => {
          throw new LegacyMigrationRequiredError('0.19.0', '0.24.0', ['registry.json']);
        }),
      },
    });
    const tooNewApp = makeTestApp({
      health: { detectHomeVersionStatus: vi.fn(async () => legacyStatus) },
      wiki: {
        buildLinkGraph: vi.fn(async () => {
          throw new HomeVersionTooNewError('0.99.0', '0.24.0');
        }),
      },
    });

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
    const app = makeTestApp({
      wiki: {
        subscribeWatch: (fn) => {
          listener = fn;
          return unsub;
        },
      },
    });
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

  it('when custom loggers are injected into health, wiki, and search services, then API requests emit structured records to those loggers', async () => {
    // Arrange
    const records: LogRecord[] = [];
    configureSync({
      sinks: { capture: (record) => records.push(record) },
      loggers: [
        { category: ['test'], lowestLevel: 'debug', sinks: ['capture'] },
        { category: [], lowestLevel: 'fatal', sinks: [] },
      ],
    });
    const app = createApiApp({
      healthService: createHealthService({
        logger: createLibLogger('test', 'health'),
        deps: makeHealthDeps(),
      }),
      wikiService: createWikiService({
        logger: createLibLogger('test', 'wiki'),
        deps: makeWikiDeps(),
      }),
      searchService: createSearchService({
        logger: createLibLogger('test', 'search'),
        deps: makeSearchDeps({
          search: vi.fn(async () => ({
            hits: [],
            engine: 'native' as const,
            fellBackToNative: true,
            error: 'qmd unavailable, fell back to native',
          })),
        }),
      }),
    });

    // Act
    const [healthRes, wikisRes, searchRes] = await Promise.all([
      app.request('/api/health'),
      app.request('/api/wikis'),
      app.request('/api/search?q=fallback&engine=qmd'),
    ]);

    // Assert
    expect(healthRes.status).toBe(200);
    expect(wikisRes.status).toBe(200);
    expect(searchRes.status).toBe(200);
    expect(records.some((r) => r.category.join('.') === 'test.health' && r.level === 'debug')).toBe(true);
    expect(records.some((r) => r.category.join('.') === 'test.wiki' && r.level === 'debug')).toBe(true);
    expect(
      records.some(
        (r) =>
          r.category.join('.') === 'test.search' &&
          r.level === 'warning' &&
          r.properties.error === 'qmd unavailable, fell back to native',
      ),
    ).toBe(true);
  });
});
