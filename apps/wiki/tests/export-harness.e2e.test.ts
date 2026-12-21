/**
 * Static-export harness e2e test (vitest, no browser).
 *
 * Runs the real export pipeline end-to-end against on-disk output and asserts the
 * emitted bundle. It is NOT opt-in and NOT skipped: if `dist-static/` is missing
 * it BUILDS it first (once), so this flagship-feature coverage always executes in
 * `mise run test` / CI — never silently skips. The `.e2e.test.ts` name keeps it
 * out of the fast `mise run test:unit` run (which excludes e2e test files by
 * their .e2e.test.ts suffix).
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WIKI_ROOT = path.resolve(__dirname, '..');
const DIST_STATIC = path.join(WIKI_ROOT, 'dist-static');
const HANDLER_ENTRY = path.join(DIST_STATIC, 'handler.js');
const EXPORT_SCRIPT = path.join(WIKI_ROOT, 'bin', 'export.mjs');

async function listFilesRecursive(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const out: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listFilesRecursive(full)));
    else out.push(full);
  }
  return out;
}

/**
 * Ensure the static Vite bundle exists — build it once if missing so the export
 * harness has something to prerender. Memoised so both beforeAll hooks share one
 * build. This is what makes the test self-sufficient (no skip, runs in CI).
 */
const BASE_MARKER = path.join(DIST_STATIC, '.diffwiki-base');
let distStaticReady: Promise<void> | undefined;
function ensureDistStatic(): Promise<void> {
  distStaticReady ??= (async () => {
    const exists = await fs
      .access(HANDLER_ENTRY)
      .then(() => true)
      .catch(() => false);
    const markedRoot = exists
      ? await fs
          .readFile(BASE_MARKER, 'utf8')
          .then((s) => s.trim() === '/')
          .catch(() => false)
      : false;
    if (exists && markedRoot) return;
    await execFileAsync('bunx', ['vite', 'build'], {
      cwd: WIKI_ROOT,
      env: { ...process.env, VITE_DIFFWIKI_STATIC: '1', DIFFWIKI_BASE: '/', DIFFWIKI_OUT_DIR: DIST_STATIC },
      timeout: 300_000,
    });
    await fs.writeFile(BASE_MARKER, '/');
  })();
  return distStaticReady;
}

/**
 * Seed a temp DIFFWIKI_HOME with a realistic collection:
 * - A root-level article with tags
 * - A nested subfolder article
 * - A subfolder with no index (tests listing generation)
 * - registry.json wired to the collection
 */
async function seedHome(homeDir: string): Promise<string> {
  const notesDir = path.join(homeDir, 'wikis', 'notes', 'repo');
  const introDir = path.join(notesDir, 'intro');
  const setupDir = path.join(notesDir, 'guide', 'setup');
  const draftDir = path.join(notesDir, 'secret-draft');
  const privateDir = path.join(notesDir, 'private-note');
  const emptyDir = path.join(notesDir, 'empty-folder');

  await fs.mkdir(path.join(introDir, '.meta', 'records'), { recursive: true });
  await fs.mkdir(setupDir, { recursive: true });
  await fs.mkdir(draftDir, { recursive: true });
  await fs.mkdir(privateDir, { recursive: true });
  await fs.mkdir(emptyDir, { recursive: true });

  await fs.writeFile(
    path.join(introDir, 'index.md'),
    `---
title: Introduction
tags:
  - overview
  - getting-started
---

# Introduction

Welcome to **diffwiki** — your local, git-friendly knowledge base.

See the [setup guide](/notes/guide/setup) to get started.

\`\`\`ts
const x: number = 42;
\`\`\`
`,
    'utf8',
  );

  await fs.writeFile(
    path.join(introDir, '.meta', 'records', '20261221-note.md'),
    `---\ntitle: Colocated Meta Note\n---\n\nMETAONLYSENTINEL should never leak to static exports.\n`,
    'utf8',
  );

  await fs.writeFile(
    path.join(setupDir, 'index.md'),
    `---
title: Setting Up
tags:
  - setup
---

# Setting Up

Run \`mise run dev\` to start the UI.
`,
    'utf8',
  );

  await fs.writeFile(
    path.join(draftDir, 'index.md'),
    `---
title: Secret Draft
status: draft
tags:
  - draft-only-tag
---

# Secret Draft

Links back to [intro](/notes/intro) but must never appear in static graph or search.
`,
    'utf8',
  );

  await fs.writeFile(
    path.join(privateDir, 'index.md'),
    `---
title: Private Note
audience: private
tags:
  - private-only-tag
---

# Private Note

Must never appear in static graph or search.
`,
    'utf8',
  );

  // An empty subfolder — the exporter should not emit a route for it (or emit
  // a listing with zero entries). This tests the robustness edge.
  // (emptyDir is created above but contains no .md files)

  const now = new Date().toISOString();
  const registry = {
    version: 2,
    wikis: [
      {
        id: `local:${notesDir}:.`,
        slug: 'notes',
        title: 'Notes',
        source: { kind: 'local' },
        path: notesDir,
        repoRoot: notesDir,
        subPath: '.',
        managed: true,
        writable: true,
        createdAt: now,
      },
    ],
  };
  await fs.writeFile(path.join(homeDir, 'wikis.json'), JSON.stringify(registry), 'utf8');
  await fs.writeFile(
    path.join(homeDir, 'config.json'),
    JSON.stringify({ defaultWiki: 'notes', version: '0.27.0' }),
    'utf8',
  );

  return notesDir;
}

let tmpHome: string;
let outDir: string;

beforeAll(async () => {
  await ensureDistStatic();

  tmpHome = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-export-e2e-')));
  outDir = path.join(tmpHome, 'dist-site');

  await seedHome(tmpHome);

  // Run the export harness (same as `mise run export`).
  await execFileAsync('node', [EXPORT_SCRIPT, '--out', outDir, '--base', '/'], {
    env: {
      ...process.env,
      DIFFWIKI_HOME: tmpHome,
      DIFFWIKI_STATIC: '1',
    },
    timeout: 120_000,
  });
}, 420_000);

afterAll(async () => {
  if (tmpHome) await fs.rm(tmpHome, { recursive: true, force: true });
});

describe('static export harness — on-disk bundle', () => {
  it('emits .nojekyll', async () => {
    await expect(fs.access(path.join(outDir, '.nojekyll'))).resolves.toBeUndefined();
  });

  it('emits search-index.json with real content and tags', async () => {
    const raw = await fs.readFile(path.join(outDir, 'search-index.json'), 'utf8');
    const idx: { wiki: string; slug: string; title: string; tags: string[] }[] = JSON.parse(raw);
    expect(Array.isArray(idx)).toBe(true);
    expect(idx.length).toBeGreaterThan(0);

    const intro = idx.find((d) => d.slug === 'intro');
    expect(intro).toBeDefined();
    expect(intro!.title).toBe('Introduction');
    // Tags must come from real frontmatter, not hard-coded [].
    expect(intro!.tags).toContain('overview');
    expect(intro!.tags).toContain('getting-started');

    const setup = idx.find((d) => d.slug === 'guide/setup');
    expect(setup).toBeDefined();
    expect(setup!.tags).toContain('setup');
    expect(raw).not.toContain('METAONLYSENTINEL');
    expect(idx.some((d) => d.slug.includes('.meta'))).toBe(false);
  });

  it('emits _data/nav-tree.json', async () => {
    const raw = await fs.readFile(path.join(outDir, '_data', 'nav-tree.json'), 'utf8');
    const nav: { wiki: { slug: string }; nodes: unknown[] }[] = JSON.parse(raw);
    expect(Array.isArray(nav)).toBe(true);
    const notesWiki = nav.find((w) => w.wiki.slug === 'notes');
    expect(notesWiki).toBeDefined();
    expect(raw).not.toContain('.meta');
  });

  it('emits _data/graph.json with nodes, the intro→setup edge, and tag hubs', async () => {
    const raw = await fs.readFile(path.join(outDir, '_data', 'graph.json'), 'utf8');
    const graph: {
      nodes: { id: string; kind: string }[];
      edges: { source: string; target: string; kind: string }[];
    } = JSON.parse(raw);
    const ids = graph.nodes.map((n) => n.id);
    expect(ids).toContain('notes/intro');
    expect(ids).toContain('notes/guide/setup');
    expect(graph.edges).toContainEqual({ source: 'notes/intro', target: 'notes/guide/setup', kind: 'link' });
    expect(graph.nodes.find((n) => n.id === 'tag:overview')).toMatchObject({ kind: 'tag' });
    expect(graph.edges).toContainEqual({ source: 'notes/intro', target: 'tag:overview', kind: 'tag' });
    // Draft and private articles and their exclusive tag hubs must never leak into static graph.json.
    expect(ids).not.toContain('notes/secret-draft');
    expect(ids).not.toContain('notes/private-note');
    expect(ids).not.toContain('tag:draft-only-tag');
    expect(ids).not.toContain('tag:private-only-tag');
  });

  it('embeds a local graph with the focus and its neighbour in each per-doc JSON', async () => {
    const docFile = path.join(outDir, '_data', 'doc', 'notes', 'intro.json');
    const doc: { graph: { focus: string; nodes: { id: string }[] } } = JSON.parse(await fs.readFile(docFile, 'utf8'));
    expect(doc.graph.focus).toBe('notes/intro');
    const ids = doc.graph.nodes.map((n) => n.id);
    expect(ids).toContain('notes/intro');
    expect(ids).toContain('notes/guide/setup');
  });

  it('emits per-doc JSON for the flat article', async () => {
    const docFile = path.join(outDir, '_data', 'doc', 'notes', 'intro.json');
    const raw = await fs.readFile(docFile, 'utf8');
    const doc: { kind: string; title: string; html: string; tags: string[] } = JSON.parse(raw);
    expect(doc.kind).toBe('doc');
    expect(doc.title).toBe('Introduction');
    // HTML must contain Shiki-highlighted code (the `ts` fence in intro.md).
    expect(doc.html).toContain('class="shiki');
    // Tags flow through from search index (and resolvePage tags from frontmatter).
    expect(Array.isArray(doc.tags)).toBe(true);
  });

  it('emits per-doc JSON for the nested article (guide/setup)', async () => {
    const docFile = path.join(outDir, '_data', 'doc', 'notes', 'guide', 'setup.json');
    const raw = await fs.readFile(docFile, 'utf8');
    const doc: { kind: string; title: string } = JSON.parse(raw);
    expect(doc.kind).toBe('doc');
    expect(doc.title).toBe('Setting Up');
  });

  it('prerenders the home page HTML', async () => {
    const html = await fs.readFile(path.join(outDir, 'index.html'), 'utf8');
    // SSR'd HTML must contain <html> scaffolding.
    expect(html).toContain('<html');
    // Should reference a JS asset (hydration bundle).
    expect(html).toMatch(/\.js/);
  });

  it('prerenders collection index HTML', async () => {
    const htmlFile = path.join(outDir, 'notes', 'index.html');
    const html = await fs.readFile(htmlFile, 'utf8');
    expect(html).toContain('<html');
  });

  it('prerenders the nested article HTML', async () => {
    const htmlFile = path.join(outDir, 'notes', 'guide', 'setup', 'index.html');
    const html = await fs.readFile(htmlFile, 'utf8');
    expect(html).toContain('<html');
  });

  it('emits client assets (the Vite bundle)', async () => {
    const assetsDir = path.join(outDir, 'assets');
    const assets = await listFilesRecursive(assetsDir);
    const jsAssets = assets.filter((f) => f.endsWith('.js'));
    expect(jsAssets.length).toBeGreaterThan(0);
  });
});

// ── Base-path variant ──────────────────────────────────────────────────────────

let bpHome: string;
let bpOutDir: string;
let bpStaticDir: string;

const BASE_PATH = '/my-wiki/';

/**
 * The sub-path variant needs a dist-static built with a MATCHING base so the
 * prerendered HTML actually references assets under `/my-wiki/`. We build a
 * dedicated bundle into a temp dir and point export.mjs at it via
 * DIFFWIKI_STATIC_DIR — this avoids clobbering the shared base-"/" dist-static
 * that the on-disk-bundle suite above depends on.
 */
beforeAll(async () => {
  bpHome = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-export-bp-')));
  bpOutDir = path.join(bpHome, 'dist-bp');
  // The base-path bundle MUST live inside the workspace so its SSR server.js can
  // resolve node_modules (react, etc.) at prerender time — a temp-dir bundle
  // outside the package tree fails module resolution.
  bpStaticDir = path.join(WIKI_ROOT, 'dist-static-bp');

  await seedHome(bpHome);

  // Build a base-path bundle and stamp its base marker so export.mjs reuses it.
  await execFileAsync('bunx', ['vite', 'build'], {
    cwd: WIKI_ROOT,
    env: { ...process.env, VITE_DIFFWIKI_STATIC: '1', DIFFWIKI_BASE: BASE_PATH, DIFFWIKI_OUT_DIR: bpStaticDir },
    timeout: 300_000,
  });
  await fs.writeFile(path.join(bpStaticDir, '.diffwiki-base'), BASE_PATH);

  await execFileAsync('node', [EXPORT_SCRIPT, '--out', bpOutDir, '--base', BASE_PATH], {
    env: {
      ...process.env,
      DIFFWIKI_HOME: bpHome,
      DIFFWIKI_STATIC: '1',
      DIFFWIKI_STATIC_DIR: bpStaticDir,
    },
    timeout: 120_000,
  });
}, 420_000);

afterAll(async () => {
  if (bpHome) await fs.rm(bpHome, { recursive: true, force: true });
  if (bpStaticDir) await fs.rm(bpStaticDir, { recursive: true, force: true });
});

describe('static export harness — sub-path base', () => {
  it('emits .nojekyll under the sub-path output', async () => {
    await expect(fs.access(path.join(bpOutDir, '.nojekyll'))).resolves.toBeUndefined();
  });

  it('emits nav-tree.json under sub-path output', async () => {
    const raw = await fs.readFile(path.join(bpOutDir, '_data', 'nav-tree.json'), 'utf8');
    expect(Array.isArray(JSON.parse(raw))).toBe(true);
  });

  it('emits search-index.json under sub-path output', async () => {
    const raw = await fs.readFile(path.join(bpOutDir, 'search-index.json'), 'utf8');
    const idx = JSON.parse(raw);
    expect(Array.isArray(idx)).toBe(true);
    // Tags must still be populated regardless of base path.
    const intro = idx.find((d: { slug: string }) => d.slug === 'intro');
    expect(intro?.tags).toContain('overview');
  });

  it('emits precomputed _data/graph.json under sub-path output without leaking draft/private nodes', async () => {
    const raw = await fs.readFile(path.join(bpOutDir, '_data', 'graph.json'), 'utf8');
    const graph = JSON.parse(raw) as { nodes: { id: string }[]; edges: { source: string; target: string }[] };
    const ids = graph.nodes.map((n) => n.id);
    expect(ids).toContain('notes/intro');
    expect(ids).toContain('notes/guide/setup');
    expect(ids).not.toContain('notes/secret-draft');
    expect(ids).not.toContain('notes/private-note');
    expect(ids).not.toContain('tag:draft-only-tag');
    expect(ids).not.toContain('tag:private-only-tag');
    expect(graph.edges.some((e) => e.source === 'notes/intro' && e.target === 'notes/guide/setup')).toBe(true);
  });

  it('emits client assets under sub-path output', async () => {
    const assetsDir = path.join(bpOutDir, 'assets');
    const assets = await listFilesRecursive(assetsDir);
    expect(assets.filter((f) => f.endsWith('.js')).length).toBeGreaterThan(0);
  });

  it('prerenders home HTML that references assets under the sub-path', async () => {
    const html = await fs.readFile(path.join(bpOutDir, 'index.html'), 'utf8');
    expect(html).toContain('<html');
    // The base-path bundle bakes DIFFWIKI_BASE into asset URLs. The SSR'd HTML
    // must link its CSS + JS bundle under /my-wiki/, not the root — otherwise a
    // GitHub Pages sub-path deploy would 404 all assets.
    expect(html).toMatch(/(href|src)="\/my-wiki\/assets\/[^"]+\.css"/);
    expect(html).toMatch(/(?:href=|src=|import\()"\/my-wiki\/assets\/[^"]+\.js"/);
    // No asset should be linked at the bare root (would break under the sub-path).
    expect(html).not.toMatch(/(?:href=|src=|import\()"\/assets\//);
  });

  it('prerenders the nested article HTML under the sub-path', async () => {
    const html = await fs.readFile(path.join(bpOutDir, 'notes', 'guide', 'setup', 'index.html'), 'utf8');
    expect(html).toContain('<html');
    expect(html).toMatch(/(?:href=|src=|import\()"\/my-wiki\/assets\//);
  });

  it('bakes the sub-path prefix into the client data-fetch base', async () => {
    const html = await fs.readFile(path.join(bpOutDir, 'index.html'), 'utf8');
    // SvelteKit initializes `$app/paths` `base` from the inline bootstrap object
    // and resolves static `_data/*` fetches against it.
    expect(html).toContain('base: "/my-wiki"');
    expect(html).toContain('data-url="/my-wiki/_data/nav-tree.json"');
  });
});

// ── Subset-export parity variant ─────────────────────────────────────────────────
// A filtered export (--exclude) must prune each page's sidebar graph preview to the
// SAME included collections as the overlay graph.json — otherwise clicking a preview
// neighbour in an excluded collection 404s (its page was never emitted). Reuses the
// shared base-"/" dist-static, so no extra Vite build.

let subHome: string;
let subOutDir: string;

beforeAll(async () => {
  await ensureDistStatic();

  subHome = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-export-sub-')));
  subOutDir = path.join(subHome, 'dist-sub');

  const notesDir = path.join(subHome, 'wikis', 'notes', 'repo');
  const refsDir = path.join(subHome, 'wikis', 'refs', 'repo');
  await fs.mkdir(path.join(notesDir, 'intro'), { recursive: true });
  await fs.mkdir(path.join(refsDir, 'spec'), { recursive: true });

  // notes/intro links cross-wiki to refs/spec (which will be excluded).
  await fs.writeFile(
    path.join(notesDir, 'intro', 'index.md'),
    `---\ntitle: Introduction\n---\n\n# Introduction\n\nSee the [spec](/refs/spec).\n`,
    'utf8',
  );
  await fs.writeFile(
    path.join(refsDir, 'spec', 'index.md'),
    `---\ntitle: Spec\n---\n\n# Spec\n\nAn out-of-wiki reference.\n`,
    'utf8',
  );

  const now = new Date().toISOString();
  const registry = {
    version: 2,
    wikis: [
      {
        id: `local:${notesDir}:.`,
        slug: 'notes',
        title: 'Notes',
        source: { kind: 'local' },
        path: notesDir,
        repoRoot: notesDir,
        subPath: '.',
        managed: true,
        writable: true,
        createdAt: now,
      },
      {
        id: `local:${refsDir}:.`,
        slug: 'refs',
        title: 'Refs',
        source: { kind: 'local' },
        path: refsDir,
        repoRoot: refsDir,
        subPath: '.',
        managed: true,
        writable: true,
        createdAt: now,
      },
    ],
  };
  await fs.writeFile(path.join(subHome, 'wikis.json'), JSON.stringify(registry), 'utf8');
  await fs.writeFile(
    path.join(subHome, 'config.json'),
    JSON.stringify({ defaultWiki: 'notes', version: '0.27.0' }),
    'utf8',
  );

  await execFileAsync('node', [EXPORT_SCRIPT, '--out', subOutDir, '--base', '/', '--all', '--exclude', 'refs'], {
    env: { ...process.env, DIFFWIKI_HOME: subHome, DIFFWIKI_STATIC: '1' },
    timeout: 120_000,
  });
}, 420_000);

afterAll(async () => {
  if (subHome) await fs.rm(subHome, { recursive: true, force: true });
});

describe('static export harness — subset export (parity)', () => {
  it('excludes the filtered collection from the overlay graph.json', async () => {
    const graph = JSON.parse(await fs.readFile(path.join(subOutDir, '_data', 'graph.json'), 'utf8')) as {
      nodes: { id: string }[];
    };
    expect(graph.nodes.some((n) => n.id.startsWith('refs/'))).toBe(false);
  });

  it("prunes an excluded neighbour from a page's sidebar graph (no 404-on-click)", async () => {
    const doc = JSON.parse(await fs.readFile(path.join(subOutDir, '_data', 'doc', 'notes', 'intro.json'), 'utf8')) as {
      graph: { nodes: { id: string }[] };
    };
    const ids = doc.graph.nodes.map((n) => n.id);
    // The cross-collection refs/spec neighbour must be pruned — its page was never
    // emitted, so a preview link to it would 404 in the static site.
    expect(ids).not.toContain('refs/spec');
    // And no per-doc JSON was emitted for the excluded page.
    await expect(fs.access(path.join(subOutDir, '_data', 'doc', 'refs', 'spec.json'))).rejects.toThrow();
  });
});
