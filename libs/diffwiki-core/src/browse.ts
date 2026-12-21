import fs from 'node:fs/promises';
import path from 'node:path';
import { ArticleNotFoundError, InvalidTargetError, WikiNotFoundError } from './errors';
import { parseArticle } from './frontmatter';
import type { ArticleContent, ArticleNode, Audience, PublishStatus } from './types';
import { findWiki } from './wikis';

// types -----------------------------------------------------------------------

interface DirTrie {
  hasIndex: boolean;
  children: Map<string, DirTrie>;
}

// api -------------------------------------------------------------------------

/**
 * Build a nested ArticleNode[] from relative index file paths (`<slug>/index.md`).
 * Pure — no I/O. Directories with child article directories become branches;
 * directories with an index file and no child article directories become leaves.
 * Branches sort first, then leaves, case-insensitive alphabetical.
 */
export function buildArticleTree(relPaths: string[]): ArticleNode[] {
  const root: DirTrie = { hasIndex: false, children: new Map() };
  for (const raw of relPaths) {
    const rel = raw.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel) continue;
    const segs = rel.split('/');
    if (segs.some((seg) => !seg || seg.startsWith('.'))) continue;
    const file = segs[segs.length - 1];
    if (!INDEX_RE.test(file)) continue;
    let cur = root;
    for (let i = 0; i < segs.length - 1; i++) {
      const seg = segs[i];
      let next = cur.children.get(seg);
      if (!next) {
        next = { hasIndex: false, children: new Map() };
        cur.children.set(seg, next);
      }
      cur = next;
    }
    cur.hasIndex = true;
  }

  const walk = (node: DirTrie, parents: string[]): ArticleNode[] => {
    const branches: ArticleNode[] = [];
    const leaves: ArticleNode[] = [];
    for (const [seg, child] of node.children.entries()) {
      const slug = [...parents, seg].join('/');
      const grandchildren = walk(child, [...parents, seg]);
      if (grandchildren.length > 0) {
        branches.push({ name: seg, title: seg, slug, children: grandchildren });
      } else if (child.hasIndex) {
        leaves.push({ name: seg, title: seg, slug });
      }
    }
    branches.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    leaves.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    return [...branches, ...leaves];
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
 * Read and resolve a single directory article by wiki slug + article slug.
 * Resolves only `<slug>/index.mdx`, `<slug>/index.md`, `<slug>/README.mdx`, or
 * `<slug>/README.md` (no flat-file fallback), guards against traversal and
 * dot-prefixed segments, and splits frontmatter.
 */
export async function readArticle(wiki: string, slug: string): Promise<ArticleContent> {
  const entry = await findWiki(wiki);
  if (!entry) throw new WikiNotFoundError(wiki);
  const wikiRoot = path.resolve(entry.path);

  const normalized = slug.replace(/\\/g, '/');
  const rawSegs = normalized.split('/').filter((s) => s !== '');
  if (rawSegs.some((s) => s === '..' || s === '.' || s.startsWith('.'))) {
    throw new InvalidTargetError(slug, 'path traversal or dot-prefixed segment detected');
  }
  const safeSlug = rawSegs.join('/');

  const inJail = (p: string) => p === wikiRoot || p.startsWith(wikiRoot + path.sep);
  const dir = path.resolve(wikiRoot, safeSlug);
  if (!inJail(dir)) throw new InvalidTargetError(slug, 'path traversal detected');

  const idx = pickIndexFile(await readdirSafe(dir));
  if (!idx) throw new ArticleNotFoundError(`${wiki}/${safeSlug}`);
  const abs = path.join(dir, idx);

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
    isIndex: true,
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
    } else if (d.isFile() && INDEX_RE.test(d.name)) {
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
    const audience =
      audienceM && (clean(audienceM[1]) === 'private' || clean(audienceM[1]) === 'system')
        ? (clean(audienceM[1]) as Audience)
        : undefined;
    const status = statusM && clean(statusM[1]) === 'draft' ? ('draft' as const) : undefined;
    const orderNum = orderM ? Number(clean(orderM[1])) : NaN;
    const order = Number.isFinite(orderNum) ? orderNum : undefined;
    return { title, audience, status, order };
  } catch {
    /* unreadable — fall back to dirname */
  } finally {
    await handle?.close();
  }
  return {};
}

async function enrichTitles(nodes: ArticleNode[], wikiRoot: string): Promise<ArticleNode[]> {
  const enriched = await Promise.all(
    nodes.map(async (node): Promise<ArticleNode> => {
      const children = node.children ? await enrichTitles(node.children, wikiRoot) : undefined;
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
      return children
        ? { ...node, title, audience, status, order, children }
        : { ...node, title, audience, status, order };
    }),
  );
  return enriched.sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER));
}
