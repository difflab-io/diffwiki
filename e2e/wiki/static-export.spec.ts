// e2e/wiki/static-export.spec.ts
import path from 'node:path';
import { test, expect, request } from '@playwright/test';
import { E2E_SCREENSHOTS_DIR } from './global-setup';
import { STATIC_URL } from './playwright.config';

const PRECOMPUTED_LATENCY_MS = 2_000;

test.describe('static export — HTTP smoke (search-index + nav-tree + wikis)', () => {
  test('search-index.json is reachable and is a non-empty array with tags', async () => {
    // Arrange
    const ctx = await request.newContext({ baseURL: STATIC_URL });

    // Act
    const idx = await ctx.get('/search-index.json');
    const data = (await idx.json()) as { wiki: string; slug: string; title: string; tags: string[] }[];
    await ctx.dispose();

    // Assert
    expect(idx.status(), 'search-index.json must be 200').toBe(200);
    expect(Array.isArray(data), 'search-index.json must be an array').toBe(true);
    expect(data.length, 'search-index.json must be non-empty').toBeGreaterThan(0);
    const intro = data.find((d) => d.slug === 'intro');
    expect(intro, 'intro doc must be indexed').toBeDefined();
    expect(intro!.tags).toContain('overview');
    // Default export exports only the default wiki (`notes`), excluding `devlog`.
    expect(data.every((d) => d.wiki === 'notes')).toBe(true);
  });

  test('_data/nav-tree.json and _data/wikis.json export only the default wiki by default', async () => {
    // Arrange
    const ctx = await request.newContext({ baseURL: STATIC_URL });

    // Act
    const nav = await ctx.get('/_data/nav-tree.json');
    const navData = (await nav.json()) as { wiki: { slug: string } }[];
    const wikisRes = await ctx.get('/_data/wikis.json');
    const wikisData = (await wikisRes.json()) as { slug: string }[];
    await ctx.dispose();

    // Assert
    expect(nav.status(), '_data/nav-tree.json must be 200').toBe(200);
    expect(navData.map((w) => w.wiki.slug)).toEqual(['notes']);
    expect(wikisRes.status(), '_data/wikis.json must be 200').toBe(200);
    expect(wikisData.map((w) => w.slug)).toEqual(['notes']);
  });

  test('per-doc JSON for a nested article is reachable', async () => {
    // Arrange
    const ctx = await request.newContext({ baseURL: STATIC_URL });

    // Act
    const doc = await ctx.get('/_data/doc/notes/guide/setup.json');
    const data = (await doc.json()) as { title: string };
    await ctx.dispose();

    // Assert
    expect(doc.status(), 'nested per-doc JSON must be 200').toBe(200);
    expect(data.title).toBe('Setting Up');
  });

  test('_data/graph.json is reachable with nodes, edges, revision, and precomputed settled layouts', async () => {
    // Arrange
    const ctx = await request.newContext({ baseURL: STATIC_URL });

    // Act
    const res = await ctx.get('/_data/graph.json');
    const g = (await res.json()) as {
      nodes: { id: string; kind: string }[];
      edges: { source: string; target: string }[];
      revision?: string;
      layouts?: {
        proximity: Record<string, { x: number; y: number }>;
        hubs: Record<string, { x: number; y: number }>;
      };
    };
    await ctx.dispose();

    // Assert
    expect(res.status(), '_data/graph.json must be 200').toBe(200);
    expect(g.nodes.some((n) => n.id === 'notes/intro')).toBe(true);
    expect(g.edges.some((e) => e.source === 'notes/intro' && e.target === 'notes/guide/setup')).toBe(true);
    expect(g.revision).toMatch(/^[0-9a-f]{16}$/);
    expect(g.layouts).toBeDefined();
    for (const node of g.nodes.filter((n) => n.kind === 'article')) {
      const pt = g.layouts!.proximity[node.id];
      expect(pt, `missing proximity layout for ${node.id}`).toBeDefined();
      expect(Number.isFinite(pt.x) && Number.isFinite(pt.y)).toBe(true);
    }
    for (const node of g.nodes) {
      const pt = g.layouts!.hubs[node.id];
      expect(pt, `missing hubs layout for ${node.id}`).toBeDefined();
      expect(Number.isFinite(pt.x) && Number.isFinite(pt.y)).toBe(true);
    }
  });

  test('per-doc graph preview only references pages that were emitted (no dangling links)', async () => {
    // Arrange
    const ctx = await request.newContext({ baseURL: STATIC_URL });

    // Act
    const doc = await ctx.get('/_data/doc/notes/intro.json');
    const data = (await doc.json()) as { graph?: { nodes: { id: string; kind: string }[] } };

    // Assert
    expect(doc.status()).toBe(200);
    expect(data.graph, 'intro doc must carry a sidebar graph').toBeDefined();
    for (const node of data.graph!.nodes) {
      if (node.kind === 'tag') continue;
      const emitted = await ctx.get(`/_data/doc/${node.id}.json`);
      expect(emitted.status(), `preview node ${node.id} must have an emitted page`).toBe(200);
    }
    await ctx.dispose();
  });
});

test.describe('static export — browser hydration and search', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(STATIC_URL, { waitUntil: 'load' });
  });

  test('home page renders the diffwiki wordmark and hides Git URL open form in static mode', async ({ page }) => {
    // Arrange / Act: loaded in beforeEach
    await expect(page.getByRole('link', { name: /diffwiki/i }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: /notes/i }).first()).toBeVisible({ timeout: 10_000 });
    await page.screenshot({
      path: path.join(E2E_SCREENSHOTS_DIR, 'static-export-home.png'),
      fullPage: true,
    });

    // Assert
    await expect(page.getByTestId('add-wiki-pill')).toHaveCount(0);
    await expect(page.getByTestId('open-git-url-form')).toHaveCount(0);
  });

  test('the nav tree hydrates with the seeded default wiki', async ({ page }) => {
    // Arrange / Act / Assert
    await expect(page.getByRole('link', { name: /notes/i }).first()).toBeVisible({ timeout: 10_000 });
  });

  test('search box is enabled and interactive', async ({ page }) => {
    // Arrange / Act / Assert
    const box = page.getByRole('searchbox').first();
    await expect(box).toBeEnabled();
  });

  test('submitting a query runs client-side search and shows a matching result', async ({ page }) => {
    // Arrange
    const apiRequests: string[] = [];
    page.on('request', (req) => {
      if (new URL(req.url()).pathname.startsWith('/api/')) apiRequests.push(req.url());
    });
    const box = page.getByRole('searchbox').first();

    // Act
    await box.fill('introduction');
    const startedAt = performance.now();
    await box.press('Enter');
    const results = page.getByTestId('search-results');
    await expect(results.getByRole('link', { name: /introduction/i }).first()).toBeVisible({
      timeout: PRECOMPUTED_LATENCY_MS,
    });
    const elapsedMs = performance.now() - startedAt;

    // Assert
    await expect(page).toHaveURL(/\/search\?q=introduction/);
    expect(elapsedMs, `client-side search took ${Math.round(elapsedMs)}ms`).toBeLessThanOrEqual(PRECOMPUTED_LATENCY_MS);
    expect(apiRequests, 'static search must never call /api/*').toEqual([]);
  });

  test('clicking a search result navigates to the article and it hydrates', async ({ page }) => {
    // Arrange
    const box = page.getByRole('searchbox').first();
    await box.fill('introduction');
    await box.press('Enter');
    const firstResult = page
      .getByTestId('search-results')
      .getByRole('link', { name: /introduction/i })
      .first();
    await expect(firstResult).toBeVisible({ timeout: 10_000 });

    // Act
    await firstResult.click();

    // Assert
    await expect(page).toHaveURL(/notes\/intro/);
    await expect(page.getByRole('heading', { name: /introduction/i }).first()).toBeVisible({ timeout: 10_000 });
  });

  test('article page has Shiki-highlighted code', async ({ page }) => {
    // Arrange / Act
    await page.goto(`${STATIC_URL}/notes/intro`, { waitUntil: 'load' });

    // Assert
    const shiki = page.locator('.shiki').first();
    await expect(shiki).toBeVisible({ timeout: 10_000 });
  });

  test('tag matching: searching a frontmatter tag returns the tagged article', async ({ page }) => {
    // Arrange
    const box = page.getByRole('searchbox').first();

    // Act
    await box.fill('overview');
    await box.press('Enter');

    // Assert
    const results = page.getByTestId('search-results');
    await expect(results).toBeVisible({ timeout: 10_000 });
    await expect(results.getByRole('link', { name: /introduction/i }).first()).toBeVisible({ timeout: 5_000 });
  });

  test('knowledge graph overlay defaults to Local and switches fast to precomputed Global _data/graph.json with zero /api/* calls', async ({
    page,
  }) => {
    // Arrange — right-hand aside (graph + TOC) renders at desktop breakpoint (>= 1344px)
    const requests: string[] = [];
    page.on('request', (req) => {
      requests.push(req.url());
    });
    await page.setViewportSize({ width: 1500, height: 900 });
    await page.goto(`${STATIC_URL}/notes/intro`, { waitUntil: 'load' });
    const expandBtn = page.getByRole('button', { name: /expand knowledge graph/i });
    await expect(expandBtn).toBeAttached({ timeout: PRECOMPUTED_LATENCY_MS });
    await expect(page.locator('svg[aria-label="Knowledge graph"] circle').first()).toBeVisible({
      timeout: PRECOMPUTED_LATENCY_MS,
    });
    const dialog = page.getByRole('dialog');

    // Act — open overlay (Local default) then switch to Global
    await expandBtn.click();
    await expect(dialog).toBeVisible({ timeout: PRECOMPUTED_LATENCY_MS });
    await expect(dialog.getByRole('radio', { name: 'Local' })).toHaveAttribute('aria-checked', 'true');
    await expect(dialog.locator('svg[aria-label="Knowledge graph"]')).toHaveAttribute('data-graph-settled', 'true', {
      timeout: PRECOMPUTED_LATENCY_MS,
    });

    const startedAt = performance.now();
    await dialog.getByRole('radio', { name: 'Global' }).click();
    await expect(dialog.locator('svg[aria-label="Knowledge graph"]')).toHaveAttribute('data-graph-settled', 'true', {
      timeout: PRECOMPUTED_LATENCY_MS,
    });
    await expect(
      dialog.locator('circle', { has: page.locator('title', { hasText: 'Svelte Runes in diffwiki' }) }).first(),
    ).toBeVisible({ timeout: PRECOMPUTED_LATENCY_MS });
    const elapsedMs = performance.now() - startedAt;

    // Assert
    expect(elapsedMs, `global graph overlay hydrated in ${Math.round(elapsedMs)}ms`).toBeLessThanOrEqual(
      PRECOMPUTED_LATENCY_MS,
    );
    expect(
      requests.some((u) => new URL(u).pathname.endsWith('/_data/graph.json')),
      'global overlay must fetch precomputed _data/graph.json',
    ).toBe(true);
    expect(
      requests.filter((u) => new URL(u).pathname.startsWith('/api/')),
      'static graph must never call /api/*',
    ).toEqual([]);
  });
});

test.describe('static export — draft/private articles are skipped', () => {
  function allPaths(nodes: { path?: string; children?: unknown[] }[]): string[] {
    const out: string[] = [];
    for (const n of nodes) {
      if (n.path) out.push(n.path);
      if (Array.isArray(n.children)) out.push(...allPaths(n.children as typeof nodes));
    }
    return out;
  }

  test('draft/private articles are absent from the search index', async () => {
    // Arrange
    const ctx = await request.newContext({ baseURL: STATIC_URL });

    // Act
    const idx = (await (await ctx.get('/search-index.json')).json()) as { slug: string }[];
    const slugs = idx.map((d) => d.slug);
    await ctx.dispose();

    // Assert
    expect(slugs).not.toContain('scratchpad');
    expect(slugs).not.toContain('confidential');
    expect(slugs).toContain('intro');
  });

  test('draft/private articles are absent from the nav tree', async () => {
    // Arrange
    const ctx = await request.newContext({ baseURL: STATIC_URL });

    // Act
    const nav = (await (await ctx.get('/_data/nav-tree.json')).json()) as {
      wiki: { slug: string };
      nodes: { path?: string; children?: unknown[] }[];
    }[];
    const notes = nav.find((w) => w.wiki.slug === 'notes');
    await ctx.dispose();

    // Assert
    expect(notes).toBeDefined();
    const paths = allPaths(notes!.nodes);
    expect(paths).not.toContain('/notes/scratchpad');
    expect(paths).not.toContain('/notes/confidential');
    expect(paths).toContain('/notes/guide/setup');
  });

  test('draft/private per-doc JSON is not emitted (404)', async () => {
    // Arrange
    const ctx = await request.newContext({ baseURL: STATIC_URL });

    // Act
    const scratchpad = await ctx.get('/_data/doc/notes/scratchpad.json');
    const confidential = await ctx.get('/_data/doc/notes/confidential.json');
    await ctx.dispose();

    // Assert
    expect(scratchpad.status()).toBe(404);
    expect(confidential.status()).toBe(404);
  });

  test('a private folder skips its whole subtree — even public children', async () => {
    // Arrange
    const ctx = await request.newContext({ baseURL: STATIC_URL });

    // Act
    const nav = (await (await ctx.get('/_data/nav-tree.json')).json()) as {
      wiki: { slug: string };
      nodes: { path?: string; children?: unknown[] }[];
    }[];
    const idx = (await (await ctx.get('/search-index.json')).json()) as { slug: string }[];
    const oldNoteRes = await ctx.get('/_data/doc/notes/archive/old-note.json');
    await ctx.dispose();

    // Assert
    const notes = nav.find((w) => w.wiki.slug === 'notes');
    const paths = allPaths(notes!.nodes);
    expect(paths).not.toContain('/notes/archive');
    expect(paths).not.toContain('/notes/archive/old-note');
    expect(idx.map((d) => d.slug)).not.toContain('archive/old-note');
    expect(oldNoteRes.status()).toBe(404);
  });

  test('draft/private articles and private folder subtrees are excluded from _data/graph.json', async () => {
    // Arrange
    const ctx = await request.newContext({ baseURL: STATIC_URL });

    // Act
    const res = await ctx.get('/_data/graph.json');
    const graph = (await res.json()) as {
      nodes: { id: string }[];
      edges: { source: string; target: string }[];
    };
    await ctx.dispose();

    // Assert
    expect(res.status()).toBe(200);
    const ids = graph.nodes.map((n) => n.id);
    expect(ids).toContain('notes/intro');
    expect(ids).not.toContain('notes/scratchpad');
    expect(ids).not.toContain('notes/confidential');
    expect(ids).not.toContain('notes/archive');
    expect(ids).not.toContain('notes/archive/old-note');
    expect(graph.edges.every((e) => ids.includes(e.source) && ids.includes(e.target))).toBe(true);
  });
});
