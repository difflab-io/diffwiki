import fs from 'node:fs/promises';
import path from 'node:path';
import { ArticleNotFoundError, InvalidTargetError, WikiNotFoundError } from './errors';
import { parseArticle } from './frontmatter';
import type { ArticleContent, ArticleNode, Audience, PublishStatus } from './types';
import { findWiki } from './wikis';

// types -----------------------------------------------------------------------

type Trie = { [seg: string]: Trie | null };

// api -------------------------------------------------------------------------

/**
 * Build a nested ArticleNode[] from a flat list of relative file paths.
 * Pure — no I/O. Directories become branches; files become leaves whose `slug`
 * is the relative path without extension. Dirs-first, then alpha (case-insensitive).
 */
export function buildArticleTree(relPaths: string[]): ArticleNode[] {
  const root: Trie = {};
  for (const raw of relPaths) {
    const rel = raw.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel) continue;
    const segs = rel.split('/');
    let cur: Trie = root;
    segs.forEach((seg, i) => {
      if (i === segs.length - 1) {
        if (!(seg in cur)) cur[seg] = null;
      } else {
        if (cur[seg] === null || !(seg in cur)) cur[seg] = {};
        cur = cur[seg] as Trie;
      }
    });
  }

  const stripExt = (f: string) => f.replace(/\.(mdx?)$/, '');

  const walk = (trie: Trie, parents: string[]): ArticleNode[] => {
    const entries = Object.entries(trie);
    const branches = entries.filter(([, v]) => v !== null) as [string, Trie][];
    const leaves = entries
      .filter(([, v]) => v === null)
      .map(([k]) => k)
      .filter((f) => !INDEX_RE.test(f));
    branches.sort(([a], [b]) => a.toLowerCase().localeCompare(b.toLowerCase()));
    leaves.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));

    const branchNodes: ArticleNode[] = branches.map(([seg, sub]) => ({
      name: seg,
      title: seg,
      slug: [...parents, seg].join('/'),
      children: walk(sub, [...parents, seg]),
    }));
    const leafNodes: ArticleNode[] = leaves.map((file) => {
      const nameNoExt = stripExt(file);
      return { name: nameNoExt, title: nameNoExt, slug: [...parents, nameNoExt].join('/') };
    });
    return [...branchNodes, ...leafNodes];
  };

  return walk(root, []);
}

/**
 * Read a wiki's (or any directory's) title, audience, and status from its index
 * page (index.md / README). Each axis is present only at its non-default value.
 */
export async function wikiMeta(
  wikiDirPath: string,
): Promise<{ title?: string; audience?: Audience; status?: PublishStatus }> {
  const idx = pickIndexFile(await readdirSafe(wikiDirPath));
  if (!idx) return {};
  const meta = await cheapMeta(path.join(wikiDirPath, idx));
  return { title: meta.title, audience: meta.audience, status: meta.status };
}

/**
 * List the article tree of a wiki, optionally scoped to a relative folder `prefix`.
 */
export async function listArticleTree(wiki: string, prefix?: string): Promise<ArticleNode[]> {
  const entry = await findWiki(wiki);
  if (!entry) throw new WikiNotFoundError(wiki);
  const rels = await collectRelPaths(entry.path);
  const normPrefix = prefix ? prefix.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') : '';
  const filtered = normPrefix ? rels.filter((r) => r === normPrefix || r.startsWith(`${normPrefix}/`)) : rels;
  return enrichTitles(buildArticleTree(filtered), path.resolve(entry.path));
}

/**
 * Read and resolve a single article by wiki slug + article slug (relative path
 * without extension). Tries `.mdx` then `.md`, then folder index, guards against
 * path traversal, and splits frontmatter.
 */
export async function readArticle(wiki: string, slug: string): Promise<ArticleContent> {
  const entry = await findWiki(wiki);
  if (!entry) throw new WikiNotFoundError(wiki);
  const wikiRoot = path.resolve(entry.path);

  const normalized = slug.replace(/\\/g, '/');
  if (normalized.split('/').some((s) => s === '..')) {
    throw new InvalidTargetError(slug, 'path traversal detected');
  }
  const safeSlug = normalized
    .split('/')
    .filter((s) => s !== '' && s !== '.')
    .join('/');

  const inJail = (p: string) => p === wikiRoot || p.startsWith(wikiRoot + path.sep);

  let abs: string | undefined;
  let isIndex = false;
  for (const rel of safeSlug ? [`${safeSlug}.mdx`, `${safeSlug}.md`] : []) {
    const candidate = path.resolve(wikiRoot, rel);
    if (!inJail(candidate)) throw new InvalidTargetError(slug, 'path traversal detected');
    try {
      await fs.access(candidate);
      abs = candidate;
      break;
    } catch {
      /* try next candidate */
    }
  }

  if (!abs) {
    const dir = path.resolve(wikiRoot, safeSlug);
    if (inJail(dir)) {
      const idx = pickIndexFile(await readdirSafe(dir));
      if (idx) {
        abs = path.join(dir, idx);
        isIndex = true;
      }
    }
  }
  if (!abs) throw new ArticleNotFoundError(`${wiki}/${safeSlug}`);

  const parsed = parseArticle(await fs.readFile(abs, 'utf8'));
  const title = parsed.title?.trim() || (safeSlug ? (safeSlug.split('/').pop() ?? safeSlug) : (entry.title ?? wiki));
  return {
    wiki,
    slug: safeSlug,
    title,
    tags: parsed.tags,
    audience: parsed.audience,
    status: parsed.status,
    body: parsed.body,
    path: abs,
    isIndex,
  };
}

// helpers ---------------------------------------------------------------------

const INDEX_RE = /^(index|readme)\.mdx?$/i;
const CHEAP_META_BYTES = 8192;

async function collectRelPaths(dir: string, rel = ''): Promise<string[]> {
  let dirents: import('node:fs').Dirent[];
  try {
    dirents = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const d of dirents) {
    if (d.name.startsWith('.')) continue;
    const childRel = rel ? `${rel}/${d.name}` : d.name;
    if (d.isDirectory()) {
      out.push(...(await collectRelPaths(path.join(dir, d.name), childRel)));
    } else if (/\.(mdx?)$/.test(d.name)) {
      out.push(childRel);
    }
  }
  return out;
}

async function readdirSafe(dir: string): Promise<string[]> {
  try {
    return await fs.readdir(dir);
  } catch {
    return [];
  }
}

function pickIndexFile(names: string[]): string | undefined {
  const rank = (n: string): number => {
    const lower = n.toLowerCase();
    const base = lower.startsWith('index') ? 0 : 1;
    const ext = lower.endsWith('.mdx') ? 0 : 1;
    return base * 2 + ext;
  };
  return names.filter((n) => INDEX_RE.test(n)).sort((a, b) => rank(a) - rank(b))[0];
}

async function cheapMeta(
  absPath: string,
): Promise<{ title?: string; audience?: Audience; status?: PublishStatus; order?: number }> {
  let handle: import('node:fs/promises').FileHandle | undefined;
  try {
    handle = await fs.open(absPath, 'r');
    const buf = Buffer.alloc(CHEAP_META_BYTES);
    const { bytesRead } = await handle.read(buf, 0, CHEAP_META_BYTES, 0);
    const snippet = buf.subarray(0, bytesRead).toString('utf8');
    const fence = /^---[ \t]*\n([\s\S]*?)(?:\n---[ \t]*\n|$)/.exec(snippet);
    if (!fence) return {};
    const inner = fence[1];
    const clean = (s: string) => s.trim().replace(/^["']|["']$/g, '');
    const titleM = /^title:\s*(.+)$/m.exec(inner);
    const audienceM = /^audience:\s*(.+)$/m.exec(inner);
    const statusM = /^status:\s*(.+)$/m.exec(inner);
    const orderM = /^order:\s*(.+)$/m.exec(inner);
    const title = titleM ? clean(titleM[1]) : undefined;
    const audience = audienceM && clean(audienceM[1]) === 'private' ? ('private' as const) : undefined;
    const status = statusM && clean(statusM[1]) === 'draft' ? ('draft' as const) : undefined;
    const orderNum = orderM ? Number(clean(orderM[1])) : NaN;
    const order = Number.isFinite(orderNum) ? orderNum : undefined;
    return { title, audience, status, order };
  } catch {
    /* unreadable — fall back to filename */
  } finally {
    await handle?.close();
  }
  return {};
}

async function enrichTitles(nodes: ArticleNode[], wikiRoot: string): Promise<ArticleNode[]> {
  const enriched = await Promise.all(
    nodes.map(async (node): Promise<ArticleNode> => {
      if (node.children) {
        const children = await enrichTitles(node.children, wikiRoot);
        let title = node.title;
        let audience = node.audience;
        let status = node.status;
        let order = node.order;
        if (node.slug) {
          const dir = path.join(wikiRoot, node.slug);
          const idx = pickIndexFile(await readdirSafe(dir));
          if (idx) {
            const meta = await cheapMeta(path.join(dir, idx));
            title = meta.title ?? title;
            audience = meta.audience ?? audience;
            status = meta.status ?? status;
            order = meta.order ?? order;
          }
        }
        return { ...node, title, audience, status, order, children };
      }
      for (const ext of ['.mdx', '.md']) {
        const meta = await cheapMeta(path.join(wikiRoot, `${node.slug}${ext}`));
        if (meta.title || meta.audience || meta.status || meta.order != null) {
          return {
            ...node,
            title: meta.title ?? node.title,
            audience: meta.audience ?? node.audience,
            status: meta.status ?? node.status,
            order: meta.order ?? node.order,
          };
        }
      }
      return node;
    }),
  );
  return enriched.sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER));
}
