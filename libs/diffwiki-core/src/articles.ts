import fs from 'node:fs/promises';
import path from 'node:path';
import { readConfig } from './config';
import { ArticleNotFoundError, InvalidTargetError, NoDefaultWikiError, WikiNotFoundError } from './errors';
import { parseArticle, patchArticle, serializeArticle } from './frontmatter';
import { mirrorSavedArticle, validateMetaArticlePath } from './meta';
import { slugifyPath } from '@diffwiki/tsutils/slug';
import type { Article, Audience, PublishStatus, WikiEntry } from './types';
import { assertWikiWritable, findWiki } from './wikis';

// types -----------------------------------------------------------------------

export interface ArticleUpdates {
  title?: string;
  body?: string;
  tags?: string[];
  audience?: Audience;
  status?: PublishStatus;
}

// api -------------------------------------------------------------------------

/** Parse "[wiki[/folder]:]title" (wiki optional) for `create` and `remove`. */
export function parseAddTarget(target: string): { wiki?: string; title: string } {
  const idx = target.indexOf(':');
  if (idx === -1) {
    const title = target.trim();
    if (!title) throw new InvalidTargetError(target, 'expected "[wiki[/folder]:]title"');
    return splitNestedTarget(undefined, title);
  }
  const wiki = target.slice(0, idx).trim();
  const title = target.slice(idx + 1).trim();
  if (!title) throw new InvalidTargetError(target, 'expected "[wiki[/folder]:]title"');
  return splitNestedTarget(wiki || undefined, title);
}

/** Parse "wiki[/folder]:path" (both required) for update/tags. */
export function parsePathTarget(target: string): { wiki: string; file: string } {
  const idx = target.indexOf(':');
  if (idx === -1) throw new InvalidTargetError(target, 'expected "wiki:path"');
  const wiki = target.slice(0, idx).trim();
  const file = target.slice(idx + 1).trim();
  if (!wiki || !file) throw new InvalidTargetError(target, 'expected "wiki:path"');
  const split = splitNestedTarget(wiki, file);
  return { wiki: split.wiki!, file: split.title };
}

export async function createArticle(opts: {
  target: string;
  tags: string[];
  body?: string;
  audience?: Audience;
  status?: PublishStatus;
}): Promise<Article> {
  const { wiki, title: rawTitle } = parseAddTarget(opts.target);
  const entry = await resolveWritableWiki(wiki, 'create');
  validateRawSegments(rawTitle, opts.target);
  const title = entry.slug === 'transcripts' ? rawTitle : leafTitle(rawTitle);
  const relPath = resolveCreateRelPath(rawTitle, opts.target);
  const filePath = path.join(entry.path, validateMetaArticlePath(relPath));
  const body = opts.body ?? `# ${title}\n`;
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(
    filePath,
    serializeArticle({ title, tags: opts.tags, body, audience: opts.audience, status: opts.status }),
    'utf8',
  );
  await mirrorSavedArticle(entry, filePath);
  return { title, tags: opts.tags, path: filePath, wiki: entry.slug };
}

/** Compose requested edits once so title/body/meta combinations retain unrelated fields. */
export async function updateArticle(target: string, updates: ArticleUpdates): Promise<Article> {
  const { filePath, entry, raw } = await loadArticle(target, false, 'update');
  if (updates.title !== undefined && !updates.title.trim())
    throw new InvalidTargetError(updates.title, 'title cannot be empty');
  const fields: Record<string, unknown> = {};
  if (updates.title !== undefined) fields.title = updates.title;
  if (updates.tags !== undefined) fields.tags = Array.from(new Set(updates.tags));
  if (updates.audience !== undefined) fields.audience = updates.audience === 'public' ? undefined : updates.audience;
  if (updates.status !== undefined) fields.status = updates.status === 'published' ? undefined : updates.status;
  const next = patchArticle(raw, fields, updates.body);
  await fs.writeFile(filePath, next, 'utf8');
  const parsed = parseArticle(next);
  await mirrorSavedArticle(entry, filePath);
  return { title: parsed.title, tags: parsed.tags, path: filePath, wiki: entry.slug };
}

export function updateArticleBody(target: string, body: string): Promise<Article> {
  return updateArticle(target, { body });
}

export function addTags(target: string, tags: string[]): Promise<Article> {
  return mutateTags(target, (current) => Array.from(new Set([...current, ...tags])));
}

export function removeTags(target: string, tags: string[]): Promise<Article> {
  const drop = new Set(tags);
  return mutateTags(target, (current) => current.filter((t) => !drop.has(t)));
}

export function setTags(target: string, tags: string[]): Promise<Article> {
  return mutateTags(target, () => Array.from(new Set(tags)));
}

/**
 * Set an article's audience and/or status. Unspecified axes are left as-is; the
 * writer drops frontmatter for default values (public/published), so setting
 * an axis back to its default cleans it out of the file.
 */
export async function setArticleMeta(
  target: string,
  meta: { audience?: Audience; status?: PublishStatus },
): Promise<Article> {
  return updateArticle(target, meta);
}

/** Delete an article's index file while preserving its colocated `.meta/` directory. */
export async function removeArticle(target: string): Promise<string> {
  const { filePath } = await loadArticle(target, true, 'remove');
  await fs.rm(filePath);
  return filePath;
}

// helpers ---------------------------------------------------------------------

const INDEX_FILE_RE = /^(?:(.+)\/)?(index|readme)\.(mdx?)$/i;

function splitNestedTarget(wiki: string | undefined, title: string): { wiki?: string; title: string } {
  if (!wiki) return { title };
  const slash = wiki.indexOf('/');
  if (slash === -1) return { wiki, title };
  const root = wiki.slice(0, slash).trim();
  const subpath = wiki.slice(slash + 1).trim();
  if (!root || !subpath) throw new InvalidTargetError(`${wiki}:${title}`, 'expected "[wiki[/folder]:]title"');
  return { wiki: root, title: `${subpath}/${title}` };
}

function leafTitle(rawTitle: string): string {
  const parts = rawTitle
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean);
  return parts[parts.length - 1] ?? rawTitle;
}

/** Reject dot-prefixed segments (including `.meta`, `.`, `..`), absolute paths, and backslashes before slugifying. */
function validateRawSegments(raw: string, originalTarget: string): void {
  if (!raw || path.isAbsolute(raw) || /[\\\0]/.test(raw)) {
    throw new InvalidTargetError(originalTarget, 'invalid article path');
  }
  const parts = raw.split('/').map((p) => p.trim());
  if (parts.some((part) => !part || part === '.' || part === '..' || part.startsWith('.'))) {
    throw new InvalidTargetError(originalTarget, 'article path segments cannot be empty or start with "."');
  }
}

function resolveCreateRelPath(rawTitle: string, originalTarget: string): string {
  const idxMatch = INDEX_FILE_RE.exec(rawTitle.trim());
  if (idxMatch) {
    const dir = idxMatch[1] ? slugifyPath(idxMatch[1]) : '';
    const fileName = `${idxMatch[2].toLowerCase()}.${idxMatch[3].toLowerCase()}`;
    return dir ? `${dir}/${fileName}` : fileName;
  }
  const slug = slugifyPath(rawTitle);
  if (!slug) throw new InvalidTargetError(originalTarget, 'title must contain at least one letter or digit');
  return `${slug}/index.md`;
}

async function resolveWritableWiki(slug: string | undefined, action: string): Promise<WikiEntry> {
  let targetSlug = slug;
  if (!targetSlug) {
    targetSlug = (await readConfig()).defaultWiki;
    if (!targetSlug) throw new NoDefaultWikiError();
  }
  const entry = await findWiki(targetSlug);
  if (!entry) throw new WikiNotFoundError(targetSlug);
  assertWikiWritable(entry, action);
  return entry;
}

function resolveCandidatePaths(file: string, originalTarget: string): string[] {
  validateRawSegments(file, originalTarget);
  const trimmed = file.trim().replace(/\/+$/, '');
  const idxMatch = INDEX_FILE_RE.exec(trimmed);
  if (idxMatch) {
    return [validateMetaArticlePath(trimmed)];
  }
  if (/\.mdx?$/i.test(trimmed)) {
    throw new ArticleNotFoundError(originalTarget);
  }
  const slug = slugifyPath(trimmed);
  if (!slug) throw new InvalidTargetError(originalTarget, 'expected a valid article slug');
  return [
    validateMetaArticlePath(`${slug}/index.mdx`),
    validateMetaArticlePath(`${slug}/index.md`),
    validateMetaArticlePath(`${slug}/README.mdx`),
    validateMetaArticlePath(`${slug}/README.md`),
  ];
}

async function loadArticle(
  target: string,
  allowDefaultWiki: boolean,
  action: string,
): Promise<{ filePath: string; entry: WikiEntry; raw: string }> {
  const { wiki, file } = allowDefaultWiki
    ? (() => {
        const parsed = parseAddTarget(target);
        return { wiki: parsed.wiki, file: parsed.title };
      })()
    : parsePathTarget(target);
  const entry = await resolveWritableWiki(wiki, action);
  const candidates = resolveCandidatePaths(file, target);
  for (const rel of candidates) {
    const filePath = path.join(entry.path, rel);
    try {
      return { filePath, entry, raw: await fs.readFile(filePath, 'utf8') };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw err;
    }
  }
  throw new ArticleNotFoundError(target);
}

async function mutateTags(target: string, fn: (tags: string[]) => string[]): Promise<Article> {
  const { raw } = await loadArticle(target, false, 'update tags');
  const parsed = parseArticle(raw);
  return updateArticle(target, { tags: fn(parsed.tags) });
}
