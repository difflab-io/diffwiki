import { createLibLogger } from '@diffwiki/tsutils/logx';
import { configureSync, resetSync, type LogRecord } from '@logtape/logtape';
import {
  DraftConflictError,
  HomeVersionTooNewError,
  InvalidTargetError,
  LegacyMigrationRequiredError,
  WikiNotFoundError,
  WikiReadOnlyError,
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
  DraftService,
  HealthService,
  SearchService,
  WikiService,
  type DraftServiceOptions,
  type HealthServiceOptions,
  type SearchServiceOptions,
  type WikiServiceOptions,
} from './services';

// fixtures --------------------------------------------------------------------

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

function makeHealthOptions(overrides: HealthServiceOptions = {}): HealthServiceOptions {
  return {
    version: '0.24.0',
    resolveHome: () => '/tmp/diffwiki-home',
    resolveTargetVersion: (version = '0.24.0') => version,
    detectHomeVersionStatus: vi.fn(async () => makeStatus()),
    ...overrides,
  };
}

function makeWikiOptions(overrides: WikiServiceOptions = {}): WikiServiceOptions {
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

function makeSearchOptions(overrides: SearchServiceOptions = {}): SearchServiceOptions {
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

function makeDraftOptions(overrides: DraftServiceOptions = {}): DraftServiceOptions {
  return {
    isStatic: () => false,
    findWiki: vi.fn(async () => makeWikiEntry('notes')),
    listDrafts: vi.fn(async () => ({
      wiki: 'notes',
      baseBranch: 'main',
      personal: { branch: 'user/alice', ahead: 0, behind: 0, changedSlugs: [], outOfDate: false },
      learning: [
        {
          topic: 'recipes',
          branch: 'learning/recipes',
          prNumber: 42,
          prUrl: 'https://github.com/acme/notes/pull/42',
          conflictFree: true,
          baseSha: '1111111111111111111111111111111111111111',
          changedSlugs: ['recipes/setup'],
        },
      ],
      overlaps: [],
    })),
    resolveDraftRef: vi.fn(async (_w, sel) => ({
      scope: sel?.scope === 'personal' || !sel ? ('personal' as const) : ('learning' as const),
      branch: sel?.scope === 'learning' ? `learning/${sel.topic}` : 'user/alice',
      ...(sel?.scope === 'pr' ? { prNumber: sel.prNumber } : {}),
    })),
    readPageAtRef: vi.fn(async (wiki, slug) => makeDocPage(wiki, slug)),
    resolvePage: vi.fn(async (wiki, slug) => makeDocPage(wiki, slug)),
    writeDraftArticle: vi.fn(async (wiki, slug, opts) => ({
      wiki,
      slug,
      branch: opts?.selector?.scope === 'learning' ? `learning/${opts.selector.topic}` : 'user/alice',
      scope: opts?.selector?.scope === 'learning' ? ('learning' as const) : ('personal' as const),
      path: `/tmp/${wiki}/${slug}/index.md`,
      title: opts?.title ?? slug,
      tags: opts?.tags ?? [],
      commitSha: '2222222222222222222222222222222222222222',
      baseSha: '2222222222222222222222222222222222222222',
      pushed: true,
      prNumber: 42,
    })),
    discardDraftArticle: vi.fn(async (wiki, slug) => ({
      wiki,
      slug,
      branch: 'learning/recipes',
      action: 'reverted' as const,
      commitSha: '3333333333333333333333333333333333333333',
      pushed: true,
      prClosed: true,
      prNumber: 42,
    })),
    publishPage: vi.fn(async (wiki, slug) => ({
      wiki,
      slug,
      sourceBranch: 'learning/recipes',
      prNumber: 43,
      prUrl: 'https://github.com/acme/notes/pull/43',
      status: 'published' as const,
      reconciledLearningBranches: ['learning/recipes'],
      rebasedPersonalBranch: true,
      brokenLinkWarnings: [],
    })),
    invalidateLinkGraph: vi.fn(),
    invalidateTimestampCache: vi.fn(),
    ...overrides,
  };
}

function makeTestApp(
  opts: {
    health?: HealthServiceOptions;
    wiki?: WikiServiceOptions;
    search?: SearchServiceOptions;
    draft?: DraftServiceOptions;
    watchHeartbeatMs?: number;
  } = {},
) {
  return createApiApp({
    healthService: new HealthService(makeHealthOptions(opts.health)),
    wikiService: new WikiService(makeWikiOptions(opts.wiki)),
    searchService: new SearchService(makeSearchOptions(opts.search)),
    draftService: new DraftService(makeDraftOptions(opts.draft)),
    watchHeartbeatMs: opts.watchHeartbeatMs ?? 60_000,
  });
}

// integration -----------------------------------------------------------------

describe('given a client calling the wiki web API', () => {
  afterEach(() => {
    resetSync();
    vi.restoreAllMocks();
  });

  it('when requesting health, wikis, navigation, graph, site config, and search modes, then every endpoint succeeds with JSON', async () => {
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

  it('when opening root, nested, or missing document paths, then decoded pages return 200 and unknown pages return 404', async () => {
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

  it('when browsing page history and past revisions, then live mode serves immutable snapshots and static mode forbids history', async () => {
    // Arrange
    const listPageHistory = vi.fn(async () => [
      {
        sha: 'abcdef1234567890abcdef1234567890abcdef12',
        shortSha: 'abcdef1',
        authorName: 'Alice',
        authorEmail: 'alice@example.test',
        date: '2026-12-24T00:00:00Z',
        subject: 'docs: seed (#7)',
        prNumber: 7,
        historicalDir: 'recipes/setup',
        metaChanged: [],
      },
    ]);
    const readPageRevision = vi.fn(async (_wiki: string, _slug: string, sha: string) => {
      if (sha === 'bad!') throw new InvalidTargetError(sha, 'invalid sha');
      if (sha === '0000000') return null;
      return {
        revision: (await listPageHistory())[0],
        rawMarkdown: '# Setup\n',
        doc: makeDocPage('notes', 'recipes/setup') as Extract<PageData, { kind: 'doc' }>,
        metaRecords: [],
      };
    });
    const app = makeTestApp({ wiki: { listPageHistory, readPageRevision } });
    const staticApp = makeTestApp({ wiki: { isStatic: () => true } });

    // Act
    const histRes = await app.request('/api/doc/notes/recipes/setup/history?limit=10');
    const revRes = await app.request('/api/doc/notes/recipes/setup/revisions/abcdef1');
    const badShaRes = await app.request('/api/doc/notes/recipes/setup/revisions/bad!');
    const missingRevRes = await app.request('/api/doc/notes/recipes/setup/revisions/0000000');
    const staticHistRes = await staticApp.request('/api/doc/notes/recipes/setup/history');

    // Assert
    expect(histRes.status).toBe(200);
    expect(listPageHistory).toHaveBeenCalledWith('notes', 'recipes/setup', { limit: 10 });
    expect((await histRes.json()).revisions).toHaveLength(1);
    expect(revRes.status).toBe(200);
    expect(revRes.headers.get('cache-control')).toContain('immutable');
    expect(badShaRes.status).toBe(400);
    expect(missingRevRes.status).toBe(404);
    expect(staticHistRes.status).toBe(403);
  });

  it('when searching with wiki, folder, engine, and mode filters, then all filters reach the search backend', async () => {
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

  it('when opening a remote wiki URL or refreshing a wiki, then valid requests update the graph while malformed or static requests are rejected', async () => {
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

  it('when the local wiki store requires migration or a newer CLI, then API routes return structured 503 recovery guidance', async () => {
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

  it('when subscribing to live reload events, then clients receive article changes and disconnect cleanly on abort', async () => {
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

  it('when custom loggers are injected into API services, then requests emit structured log records to those loggers', async () => {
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
      healthService: new HealthService(makeHealthOptions({ logger: createLibLogger('test', 'health') })),
      wikiService: new WikiService(makeWikiOptions({ logger: createLibLogger('test', 'wiki') })),
      searchService: new SearchService(
        makeSearchOptions({
          logger: createLibLogger('test', 'search'),
          search: vi.fn(async () => ({
            hits: [],
            engine: 'native' as const,
            fellBackToNative: true,
            error: 'qmd unavailable, fell back to native',
          })),
        }),
      ),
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

  describe('given a contributor working on an open topic learning PR', () => {
    it('when saving a draft over a newer commit, then the server rejects the stale edit with 409 Conflict', async () => {
      // Arrange
      const app = makeTestApp({
        draft: {
          writeDraftArticle: vi.fn(async () => {
            throw new DraftConflictError('learning/recipes', 'aaaaaaa', 'bbbbbbb');
          }),
        },
      });

      // Act
      const res = await app.request('/api/drafts/notes/recipes/setup', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          body: '# Stale edit\n',
          selector: { scope: 'learning', topic: 'recipes' },
          baseSha: 'aaaaaaa',
        }),
      });

      // Assert
      expect(res.status).toBe(409);
      const payload = await res.json();
      expect(payload.code).toBe('DraftConflictError');
      expect(payload.actualSha).toBe('bbbbbbb');
    });

    it('when saving a learning draft with the latest base revision, then the commit lands on that topic PR', async () => {
      // Arrange
      const writeDraftArticle = vi.fn(async () => ({
        wiki: 'notes',
        slug: 'recipes/setup',
        branch: 'learning/recipes',
        scope: 'learning' as const,
        path: '/tmp/notes/recipes/setup/index.md',
        title: 'Setup',
        tags: [],
        commitSha: '2222222',
        baseSha: '2222222',
        pushed: true,
        prNumber: 42,
      }));
      const app = makeTestApp({ draft: { writeDraftArticle } });

      // Act
      const res = await app.request('/api/drafts/notes/recipes/setup', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title: 'Setup',
          body: '# Setup\n\nUpdated.\n',
          selector: { scope: 'learning', topic: 'recipes' },
          baseSha: '1111111',
        }),
      });

      // Assert
      expect(res.status).toBe(200);
      const payload = await res.json();
      expect(payload.branch).toBe('learning/recipes');
      expect(payload.prNumber).toBe(42);
      expect(writeDraftArticle).toHaveBeenCalledWith(
        'notes',
        'recipes/setup',
        expect.objectContaining({ selector: { scope: 'learning', topic: 'recipes' }, baseSha: '1111111' }),
      );
    });

    it('when discarding the last change in a learning PR, then the page reverts and the empty PR closes', async () => {
      // Arrange
      const app = makeTestApp();

      // Act
      const res = await app.request('/api/drafts/notes/recipes/setup?scope=learning&topic=recipes', {
        method: 'DELETE',
      });

      // Assert
      expect(res.status).toBe(200);
      const payload = await res.json();
      expect(payload.action).toBe('reverted');
      expect(payload.prClosed).toBe(true);
    });

    it('when publishing a page from a specific learning PR, then the page publishes and the learning PR reconciles', async () => {
      // Arrange
      const app = makeTestApp();

      // Act
      const res = await app.request('/api/drafts/notes/recipes/setup/publish', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ selector: { scope: 'pr', prNumber: 42 } }),
      });

      // Assert
      expect(res.status).toBe(200);
      const payload = await res.json();
      expect(payload.status).toBe('published');
      expect(payload.reconciledLearningBranches).toContain('learning/recipes');
    });
  });

  it('given a read-only wiki, when a client attempts to save a draft, then writes are forbidden while reading and history still work', async () => {
    // Arrange
    const app = makeTestApp({
      wiki: { listPageHistory: vi.fn(async () => []) },
      draft: {
        writeDraftArticle: vi.fn(async () => {
          throw new WikiReadOnlyError('notes', 'edit draft');
        }),
      },
    });

    // Act
    const putRes = await app.request('/api/drafts/notes/recipes/setup', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ body: '# Blocked\n' }),
    });
    const docRes = await app.request('/api/doc/notes/recipes/setup');
    const histRes = await app.request('/api/doc/notes/recipes/setup/history');

    // Assert
    expect(putRes.status).toBe(403);
    expect(docRes.status).toBe(200);
    expect(histRes.status).toBe(200);
  });

  it('when hosted auth and actor resolution are configured, then unauthenticated requests get 401 and authenticated edits record the caller identity', async () => {
    // Arrange
    const writeDraftArticle = vi.fn(async () => ({
      wiki: 'notes',
      slug: 'recipes/setup',
      branch: 'user/di-actor',
      scope: 'personal' as const,
      path: '/tmp/notes/recipes/setup/index.md',
      title: 'Setup',
      tags: [],
      commitSha: '9999999',
      baseSha: '9999999',
      pushed: false,
    }));
    const app = createApiApp({
      healthService: new HealthService(makeHealthOptions()),
      wikiService: new WikiService(makeWikiOptions()),
      searchService: new SearchService(makeSearchOptions()),
      draftService: new DraftService(makeDraftOptions({ writeDraftArticle })),
      authMiddleware: async (c, next) => {
        if (c.req.header('x-test-auth') !== 'ok') return c.json({ error: 'Unauthorized' }, 401);
        await next();
      },
      resolveActor: () => ({ username: 'di-actor', teams: ['@difflab-io/core'] }),
    });

    // Act
    const unauth = await app.request('/api/drafts/notes');
    const authed = await app.request('/api/drafts/notes/recipes/setup', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'x-test-auth': 'ok' },
      body: JSON.stringify({ body: '# Authenticated edit\n' }),
    });

    // Assert
    expect(unauth.status).toBe(401);
    expect(authed.status).toBe(200);
    expect(writeDraftArticle).toHaveBeenCalledWith(
      'notes',
      'recipes/setup',
      expect.objectContaining({ actor: 'di-actor' }),
    );
  });

  it('given a learning draft backed by an MDX file, when loading the draft, then the MDX body and base revision are returned', async () => {
    // Arrange
    const app = makeTestApp({
      draft: {
        resolveDraftRef: vi.fn(async () => ({
          scope: 'learning' as const,
          branch: 'learning/mdx-topic',
          topic: 'mdx-topic',
          prNumber: 7,
        })),
        gitRevParse: vi.fn(async (_repoRoot, ref) => (ref === 'refs/heads/learning/mdx-topic' ? 'abc1234' : undefined)),
        gitShow: vi.fn(async (_repoRoot, _ref, repoRel) =>
          repoRel === 'recipes/mdx-guide/index.mdx'
            ? '---\ntitle: MDX Guide\n---\n\n# MDX Guide\n\nMDX body.'
            : undefined,
        ),
        readPageAtRef: vi.fn(async () => ({
          kind: 'doc' as const,
          wiki: 'notes',
          slug: 'recipes/mdx-guide',
          title: 'MDX Guide',
          tags: [],
          html: '<p>MDX body.</p>',
          toc: [],
          path: '/notes/recipes/mdx-guide',
          graph: { focus: 'notes/recipes/mdx-guide', nodes: [], edges: [] },
        })),
      },
    });

    // Act
    const res = await app.request('/api/drafts/notes/recipes/mdx-guide?scope=learning&topic=mdx-topic');

    // Assert
    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(payload.title).toBe('MDX Guide');
    expect(payload.body).toContain('MDX body.');
    expect(payload.baseSha).toBe('abc1234');
    expect(payload.prNumber).toBe(7);
  });
});
