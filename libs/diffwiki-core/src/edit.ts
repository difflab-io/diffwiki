import { readArticle } from './browse';
import { getConfigValue } from './config';
import { WikiNotFoundError } from './errors';
import { wikisDir } from './paths';
import { resolveCwdWiki } from './repo';
import { assertWikiWritable, findWiki } from './wikis';

// types -----------------------------------------------------------------------

/** What `diffwiki edit` resolved to open: a single article file, a wiki dir, or the wikis root. */
export interface EditTarget {
  /** Absolute filesystem path to hand to the editor. */
  path: string;
  kind: 'article' | 'wiki' | 'root';
}

// api -------------------------------------------------------------------------

/**
 * Resolve the filesystem path `diffwiki edit [target]` should open, enforcing
 * read-only protection before opening any wiki or article.
 *
 * - `wiki:slug` -> that article's file (throws if read-only or missing).
 * - `wiki`      -> that wiki's content directory (throws if read-only or missing).
 * - (no target) -> the current repo's wiki dir, else configured `defaultWiki`, else `~/.diffwiki/wikis`.
 */
export async function resolveEditTarget(target: string | undefined, cwd: string): Promise<EditTarget> {
  if (target && target.trim()) {
    const [wikiSlug, ...rest] = target.trim().split(':');
    const slug = rest.join(':');
    const entry = await findWiki(wikiSlug);
    if (!entry) throw new WikiNotFoundError(wikiSlug);
    assertWikiWritable(entry, 'edit');
    if (slug) {
      const article = await readArticle(wikiSlug, slug);
      return { path: article.path, kind: 'article' };
    }
    return { path: entry.path, kind: 'wiki' };
  }
  const cwdWiki = await resolveCwdWiki(cwd);
  if (cwdWiki) {
    assertWikiWritable(cwdWiki, 'edit');
    return { path: cwdWiki.path, kind: 'wiki' };
  }
  const defaultSlug = await getConfigValue('defaultWiki');
  if (defaultSlug) {
    const entry = await findWiki(defaultSlug);
    if (entry) {
      assertWikiWritable(entry, 'edit');
      return { path: entry.path, kind: 'wiki' };
    }
  }
  return { path: wikisDir(), kind: 'root' };
}

/**
 * Resolve the editor command argv used by `diffwiki edit`, in precedence order:
 * `--editor` flag -> config `editor` -> `$VISUAL` -> `$EDITOR`. Returns undefined when
 * none is set (the caller prints guidance).
 */
export async function resolveEditorCommand(flag?: string): Promise<string[] | undefined> {
  const raw = flag ?? (await getConfigValue('editor')) ?? process.env.VISUAL ?? process.env.EDITOR;
  if (!raw || !raw.trim()) return undefined;
  return raw.trim().split(/\s+/);
}
