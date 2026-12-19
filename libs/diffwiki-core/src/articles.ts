import fs from 'node:fs/promises';
import path from 'node:path';
import { readConfig } from './config';
import { ArticleNotFoundError, InvalidTargetError, NoDefaultWikiError, WikiNotFoundError } from './errors';
import { parseArticle, patchArticle, serializeArticle } from './frontmatter';
import { mirrorSavedArticle, validateMetaArticlePath } from './meta';
import { slugifyPath } from './slugify';
import type { Article, Audience, PluginEvent, PublishStatus, WikiEntry } from './types';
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
  const title = entry.slug === 'transcripts' ? rawTitle : leafTitle(rawTitle);
  const filePath = path.join(entry.path, validateMetaArticlePath(`${slugifyPath(rawTitle)}.md`));
  const body = opts.body ?? `# ${title}\n`;
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(
    filePath,
    serializeArticle({ title, tags: opts.tags, body, audience: opts.audience, status: opts.status }),
    'utf8',
  );
  void fireHook('article-created', entry.slug, path.relative(entry.path, filePath));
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
  void fireHook('article-updated', entry.slug, path.relative(entry.path, filePath));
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

export async function removeArticle(target: string): Promise<string> {
  const { filePath, entry } = await loadArticle(target, true, 'remove');
  await fs.rm(filePath);
  void fireHook('article-removed', entry.slug, path.relative(entry.path, filePath));
  return filePath;
}

// helpers ---------------------------------------------------------------------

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

async function fireHook(event: PluginEvent, wiki: string, relPath?: string): Promise<void> {
  try {
    const { emitPluginEvent } = await import('./plugins/events');
    await emitPluginEvent(event, wiki, relPath);
  } catch {
    /* never let a hook failure surface into a mutation */
  }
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

function ensureMdPath(file: string): string {
  if (/\.mdx?$/.test(file)) return file;
  return `${slugifyPath(file)}.md`;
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
  const filePath = path.join(entry.path, validateMetaArticlePath(ensureMdPath(file)));
  try {
    return { filePath, entry, raw: await fs.readFile(filePath, 'utf8') };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new ArticleNotFoundError(target);
    throw err;
  }
}

async function mutateTags(target: string, fn: (tags: string[]) => string[]): Promise<Article> {
  const { raw } = await loadArticle(target, false, 'update tags');
  const parsed = parseArticle(raw);
  return updateArticle(target, { tags: fn(parsed.tags) });
}
