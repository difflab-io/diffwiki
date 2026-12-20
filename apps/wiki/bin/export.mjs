#!/usr/bin/env node
// Static site generator. Runs on Node + diffwiki-core + the shipped dist-static
// SvelteKit adapter-node bundle (no Vite at export time). Emits _data JSON +
// search-index.json, copies client assets, then prerenders every route.
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { mkdir, writeFile, cp, readFile, access } from 'node:fs/promises';
import { rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  buildLinkGraph,
  buildNavTree,
  buildSiteConfig,
  buildWikis,
  listWikis,
  readConfig,
  resolveCwdWiki,
  resolvePage,
  resolveWikiSelection,
  seedProjectHome,
} from 'diffwiki-core';

const { buildSearchIndex } = await import('../dist/export-deps.mjs').catch(() => import('diffwiki-search'));

const execFileAsync = promisify(execFile);

const argv = process.argv.slice(2);
const flag = (name, def) => {
  const i = argv.indexOf(name);
  return i !== -1 && argv[i + 1] ? argv[i + 1] : def;
};
const hasFlag = (name) => argv.includes(name);

const outDir = path.resolve(flag('--out', 'dist-site'));
let base = flag('--base', '/');
if (!base.startsWith('/')) base = `/${base}`;
if (!base.endsWith('/')) base = `${base}/`;

const splitCsv = (v) =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
const explicitWikis = splitCsv(flag('--wiki', ''));
const exportAll = hasFlag('--all');
const filterGlobs = splitCsv(flag('--filter', ''));
const excludeGlobs = splitCsv(flag('--exclude', ''));

process.env.DIFFWIKI_STATIC = '1';

const projectIdx = argv.indexOf('--project');
const projectDir =
  projectIdx !== -1
    ? argv[projectIdx + 1] && !argv[projectIdx + 1].startsWith('--')
      ? path.resolve(argv[projectIdx + 1])
      : process.cwd()
    : undefined;
let projectHome;
if (projectDir !== undefined) {
  projectHome = (await seedProjectHome(projectDir)).home;
  process.env.DIFFWIKI_HOME = projectHome;
  process.env.DIFFWIKI_PROJECT_DIR = projectDir;
  process.on('exit', () => {
    try {
      rmSync(projectHome, { recursive: true, force: true });
    } catch {
      /* best-effort */
    }
  });
  console.log(`[diffwiki] project mode: ${path.join(projectDir, 'diffwiki.yaml')}`);
}

const pkgRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const staticDir = process.env.DIFFWIKI_STATIC_DIR
  ? path.resolve(process.env.DIFFWIKI_STATIC_DIR)
  : path.join(pkgRoot, 'dist-static');
const dataDir = path.join(outDir, '_data');
const baseMarker = path.join(staticDir, '.diffwiki-base');

async function ensureDistStatic() {
  const forceBuild = process.env.DIFFWIKI_FORCE_BUILD === '1';
  const built = await access(path.join(staticDir, 'handler.js'))
    .then(() => true)
    .catch(() => false);
  const builtBase = built ? await readFile(baseMarker, 'utf8').then((s) => s.trim()).catch(() => '/') : null;
  if (built && builtBase === base && !forceBuild) return;
  try {
    console.log(`[diffwiki] building static bundle (base ${base})…`);
    const require = createRequire(import.meta.url);
    const vitePkgDir = path.dirname(require.resolve('vite/package.json'));
    const viteBin = path.join(vitePkgDir, 'bin', 'vite.js');
    await execFileAsync(process.execPath, [viteBin, 'build'], {
      cwd: pkgRoot,
      env: {
        ...process.env,
        VITE_DIFFWIKI_STATIC: '1',
        DIFFWIKI_BASE: base,
        DIFFWIKI_OUT_DIR: staticDir,
      },
    });
    await writeFile(baseMarker, base);
  } catch (err) {
    if (built) {
      console.warn(
        `[diffwiki] could not rebuild dist-static (${err.message}); using the existing bundle — base "${base}" may not match.`,
      );
    } else {
      throw new Error(
        'dist-static is missing and could not be built (needs the workspace + Vite). Run `mise run build:pages`, or build the app first.',
      );
    }
  }
}

const allSlugs = (await listWikis()).map((w) => w.slug);
let includedList;
if (projectDir !== undefined) {
  includedList = allSlugs;
} else if (explicitWikis.length > 0) {
  const missing = explicitWikis.filter((s) => !allSlugs.includes(s));
  if (missing.length > 0) {
    console.error(`Export aborted: unknown wiki(s): ${missing.join(', ')}`);
    process.exit(1);
  }
  includedList = explicitWikis;
} else if (exportAll || filterGlobs.length > 0 || excludeGlobs.length > 0) {
  const selection = resolveWikiSelection(allSlugs, { filter: filterGlobs, exclude: excludeGlobs });
  if (selection.errors.length > 0) {
    console.error('Export aborted:\n' + selection.errors.map((e) => `  - ${e}`).join('\n'));
    process.exit(1);
  }
  includedList = selection.included;
} else {
  const cwdWiki = await resolveCwdWiki(process.cwd());
  const defaultSlug = cwdWiki?.slug ?? (await readConfig()).defaultWiki;
  if (!defaultSlug || !allSlugs.includes(defaultSlug)) {
    console.error(
      'Export aborted: no default wiki configured. Pass -w <slug>, --all, --project, or run `diffwiki config set defaultWiki <slug>`.',
    );
    process.exit(1);
  }
  includedList = [defaultSlug];
}

const included = new Set(includedList);
console.log(`Exporting ${included.size}/${allSlugs.length} wiki(s): ${includedList.join(', ')}`);

await ensureDistStatic();

// 1. Emit _data + search index (filtered to the selected wikis).
await mkdir(dataDir, { recursive: true });
const nav = (await buildNavTree()).filter((wt) => included.has(wt.wiki.slug));
await writeFile(path.join(dataDir, 'nav-tree.json'), JSON.stringify(nav));
await writeFile(
  path.join(dataDir, 'wikis.json'),
  JSON.stringify((await buildWikis()).filter((w) => included.has(w.slug))),
);
await writeFile(path.join(dataDir, 'site.json'), JSON.stringify(await buildSiteConfig()));
await writeFile(
  path.join(outDir, 'search-index.json'),
  JSON.stringify((await buildSearchIndex()).filter((d) => included.has(d.wiki))),
);

const fullGraph = await buildLinkGraph();
const articleNodes = fullGraph.nodes.filter((n) => n.kind === 'article' && included.has(n.wiki));
const survivingIds = new Set([
  ...articleNodes.map((n) => n.id),
  ...fullGraph.nodes.filter((n) => n.kind === 'tag').map((n) => n.id),
]);
const includedEdges = fullGraph.edges.filter((e) => survivingIds.has(e.source) && survivingIds.has(e.target));
const connectedTagIds = new Set(includedEdges.filter((e) => e.kind === 'tag').map((e) => e.target));
const includedNodes = [...articleNodes, ...fullGraph.nodes.filter((n) => n.kind === 'tag' && connectedTagIds.has(n.id))];
await writeFile(path.join(dataDir, 'graph.json'), JSON.stringify({ nodes: includedNodes, edges: includedEdges }));

const routes = new Set(['/']);
const collectPaths = (nodes, acc) => {
  for (const n of nodes) {
    if (n.path) acc.push(n.path);
    if (n.children) collectPaths(n.children, acc);
  }
};
for (const wt of nav) {
  const wiki = wt.wiki.slug;
  routes.add(`/${wiki}`);
  await mkdir(path.join(dataDir, 'doc', wiki), { recursive: true });
  await writeFile(
    path.join(dataDir, 'doc', wiki, 'index.json'),
    JSON.stringify(await resolvePage(wiki, '', { include: included })),
  );
  const paths = [];
  collectPaths(wt.nodes, paths);
  for (const p of paths) {
    routes.add(p);
    const slug = p.slice(`/${wiki}/`.length);
    const file = path.join(dataDir, 'doc', wiki, `${slug}.json`);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(await resolvePage(wiki, slug, { include: included })));
  }
}

routes.add('/search');

// 2. Copy hashed client assets into the output root.
const baseSubdir = base.replace(/^\/|\/$/g, '');
const clientDir = baseSubdir ? path.join(staticDir, 'client', baseSubdir) : path.join(staticDir, 'client');
await cp(clientDir, outDir, { recursive: true });

// 3. Prerender via the built adapter-node handler on an ephemeral loopback port.
process.env.DIFFWIKI_EXPORT_OUT_DIR = outDir;
const { handler } = await import(path.join(staticDir, 'handler.js'));

const prerenderServer = http.createServer((req, res) => {
  handler(req, res);
});

await new Promise((resolve) => prerenderServer.listen(0, '127.0.0.1', resolve));
const address = prerenderServer.address();
const port = typeof address === 'object' && address ? address.port : 0;
const origin = `http://127.0.0.1:${port}`;

let count = 0;
try {
  const basePrefix = base.replace(/\/$/, '');
  for (const route of routes) {
    const url = `${origin}${basePrefix}${route === '/' ? '/' : route}`;
    const res = await fetch(url, { redirect: 'follow' });
    if (!res.ok) {
      throw new Error(`Prerender failed for ${route}: HTTP ${res.status}`);
    }
    const html = await res.text();
    const rel = route === '/' ? 'index.html' : `${route.replace(/^\//, '')}/index.html`;
    const file = path.join(outDir, rel);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, html);
    count += 1;
  }
} finally {
  prerenderServer.closeIdleConnections?.();
  await new Promise((resolve) => prerenderServer.close(resolve));
}

await writeFile(path.join(outDir, '.nojekyll'), '');
console.log(`Exported ${count} routes to ${outDir}`);
