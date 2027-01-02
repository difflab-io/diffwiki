import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseDocument, stringify } from 'yaml';
import { createLibLogger } from '@diffwiki/tsutils/logx';
import { defineService, type BaseServiceDeps } from '@diffwiki/tsutils/service';
import { slugify } from '@diffwiki/tsutils/slug';
import { DiffwikiError, InvalidTargetError, WikiNotFoundError } from './errors';
import type { WikiEntry } from './types';
import { findWiki, listWikis } from './wikis';

// types -----------------------------------------------------------------------

export type MetaKind = (typeof META_KINDS)[number];
export type TrackedMetaKind = (typeof TRACKED_META_KINDS)[number];
export type LocalMetaKind = (typeof LOCAL_META_KINDS)[number];
export type MetaStatus = 'active' | 'deprecated';
type WikiTarget = Pick<WikiEntry, 'slug' | 'path'>;

export interface MetaResult {
  created: string[];
  kept: string[];
  index_paths: string[];
  warnings: string[];
  errors: string[];
}

export interface MetaRecordResult {
  id: string;
  path: string;
  target: string;
  manifest_path: string;
  /** Alias for `manifest_path` retained for existing callers. */
  mirror_path?: string;
  index_paths: string[];
}

export interface CreateMetaRecordOptions {
  /** Human title slugified into `YYYYMMDD-<slug>.md` (defaults to template kind). */
  title?: string;
  /** Permit custom user-defined `category: meta` template shapes beyond `META_KINDS`. */
  allowCustomKind?: boolean;
}

export interface DeprecateMetaOptions {
  /** Relative path to the newer record that supersedes this one. */
  supersededBy?: string;
  /** Short Simple English explanation for why this record was overturned. */
  reason?: string;
}

interface ParsedRecord {
  id: string;
  file: string;
  kind: string;
  title?: string;
  articleDir: string;
  articlePath?: string;
  status: MetaStatus;
  supersededBy?: string;
  deprecatedReason?: string;
}

export type MetaServiceDeps = BaseServiceDeps;

export interface MetaServiceApi {
  ensureWikiMeta(entry: Pick<WikiEntry, 'slug' | 'path' | 'writable'>): Promise<string>;
  ensureArticleMeta(entry: Pick<WikiEntry, 'slug' | 'path' | 'writable'>, articlePath: string): Promise<string>;
  init(entries: Pick<WikiEntry, 'slug' | 'path' | 'writable'>[]): Promise<MetaResult>;
  reindex(wikiOrEntries?: string | Pick<WikiEntry, 'slug' | 'path' | 'writable'>[]): Promise<MetaResult>;
  createRecord(
    entry: Pick<WikiEntry, 'slug' | 'path' | 'writable'>,
    target: string | undefined,
    kind: string,
    content: string,
    opts?: CreateMetaRecordOptions,
  ): Promise<MetaRecordResult>;
  deprecateRecord(
    entry: Pick<WikiEntry, 'slug' | 'path' | 'writable'>,
    recordRelPath: string,
    opts?: DeprecateMetaOptions,
  ): Promise<MetaRecordResult>;
}

// api -------------------------------------------------------------------------

export const TRACKED_META_KINDS = [
  'pr-learning',
  'codebase-learning',
  'external-source-learning',
  'session-learning',
  'incident-learning',
  'dream-learning',
] as const;

export const LOCAL_META_KINDS = ['session-summary', 'external-source-extract'] as const;

export const META_KINDS = [...LOCAL_META_KINDS, ...TRACKED_META_KINDS] as const;

/** True when a metadata kind is raw/local-only and belongs under gitignored `.meta/local/`. */
export function isLocalMetaKind(kind: string): boolean {
  return (LOCAL_META_KINDS as readonly string[]).includes(kind);
}

const log = createLibLogger('diffwiki', 'meta');

/** Exact article index path relative to a wiki root; rejects traversal and dot-prefixed segments. */
export function validateMetaArticlePath(file: string): string {
  if (
    !/\.mdx?$/i.test(file) ||
    path.isAbsolute(file) ||
    /[\\\0]/.test(file) ||
    file.split('/').some((part) => !part || part === '.' || part === '..' || part.startsWith('.'))
  ) {
    throw new InvalidTargetError(file, 'expected an exact relative .md/.mdx file path without traversal');
  }
  return file;
}

/** Resolve an article target (slug like `guide/setup` or index path `guide/setup/index.md`) to its relative index file path. */
export async function resolveMetaArticleFile(entry: WikiTarget, articleTarget: string): Promise<string> {
  const cleaned = articleTarget
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  if (
    !cleaned ||
    /[\\\0]/.test(cleaned) ||
    cleaned.split('/').some((p) => !p || p === '.' || p === '..' || p.startsWith('.'))
  ) {
    throw new InvalidTargetError(articleTarget, 'expected a relative article slug or index.md path without traversal');
  }
  if (/\.mdx?$/i.test(cleaned)) {
    validateMetaArticlePath(cleaned);
    const base = path.basename(cleaned);
    if (!INDEX_RE.test(base)) {
      throw new InvalidTargetError(articleTarget, 'articles must be directory index files (<slug>/index.md)');
    }
    const full = await checkedInRoot(entry.path, path.resolve(entry.path, cleaned));
    try {
      if (!(await fs.stat(full)).isFile()) throw new InvalidTargetError(articleTarget, 'article path is not a file');
    } catch (err) {
      if (missing(err)) throw new InvalidTargetError(articleTarget, 'article does not exist in wiki');
      throw err;
    }
    return cleaned;
  }

  for (const name of ['index.mdx', 'index.md', 'README.mdx', 'README.md']) {
    const rel = `${cleaned}/${name}`;
    const full = path.resolve(entry.path, rel);
    try {
      await checkedInRoot(entry.path, full);
      if ((await fs.stat(full)).isFile()) return rel;
    } catch (err) {
      if (missing(err)) continue;
      throw err;
    }
  }
  throw new InvalidTargetError(articleTarget, 'article directory index.md not found in wiki');
}

/** Return the colocated `.meta/` directory for a wiki root or relative article directory (`"."` for wiki root). */
export function colocatedMetaDir(wikiRoot: string, articleDir = '.'): string {
  const base = path.resolve(wikiRoot);
  return articleDir === '.' || articleDir === '' ? path.join(base, '.meta') : path.join(base, articleDir, '.meta');
}

/** Ensure `<wiki-root>/.meta/META.md` exists without overwriting user notes. */
export async function ensureWikiMeta(entry: WikiTarget): Promise<string> {
  validateWikiSlug(entry.slug);
  const wikiRoot = await resolveWikiRoot(entry.path);
  const index = path.join(colocatedMetaDir(wikiRoot), 'META.md');
  await seed(wikiRoot, index, `Sources for ${entry.slug}`);
  return index;
}

/** Ensure `<article-dir>/.meta/META.md` exists beside `<article-dir>/index.md`. */
export async function ensureArticleMeta(entry: WikiTarget, articlePath: string): Promise<string> {
  const relative = validateMetaArticlePath(articlePath);
  await ensureWikiMeta(entry);
  const wikiRoot = await resolveWikiRoot(entry.path);
  const dir = articleDirFromPath(relative);
  const manifest = path.join(colocatedMetaDir(wikiRoot, dir), 'META.md');
  const label = dir === '.' ? entry.slug : `${entry.slug}:${dir}`;
  if (await seed(wikiRoot, manifest, `Sources for ${label}`)) {
    await reindexMeta([entry]);
  }
  return manifest;
}

/** A successful article write must remain visible when its colocated `.meta/` manifest cannot be saved. */
export async function mirrorSavedArticle(entry: WikiTarget, file: string): Promise<void> {
  try {
    const rel = path.relative(path.resolve(entry.path), path.resolve(file)).split(path.sep).join('/');
    await ensureArticleMeta(entry, rel);
  } catch (err) {
    throw new DiffwikiError(
      `Article saved at ${file}, but metadata setup failed: ${String(err)}. Repair with: diffwiki meta init ${entry.slug}`,
    );
  }
}

/** Rebuild only generated fenced listings in colocated `.meta/META.md` files. Raw records and human notes stay untouched. */
export async function reindexMeta(wikiOrEntries?: string | WikiTarget[]): Promise<MetaResult> {
  const result: MetaResult = { created: [], kept: [], index_paths: [], warnings: [], errors: [] };
  const entries = await resolveReindexTargets(wikiOrEntries);

  for (const entry of entries) {
    try {
      validateWikiSlug(entry.slug);
      const wikiRoot = await resolveWikiRoot(entry.path);
      const wikiIndex = path.join(colocatedMetaDir(wikiRoot), 'META.md');
      await checkedInRoot(wikiRoot, wikiIndex);
      if (!(await fileExists(wikiIndex))) {
        await seed(wikiRoot, wikiIndex, `Sources for ${entry.slug}`);
      }

      const articleDirs = await discoverArticleAndMetaDirs(wikiRoot);
      const allRecords = await collectAllRecords(wikiRoot, entry.slug, articleDirs, result.warnings, 'tracked');
      const localRecords = await collectAllRecords(wikiRoot, entry.slug, articleDirs, result.warnings, 'local');
      const pageBuckets = new Map<string, { active: ParsedRecord[]; deprecated: ParsedRecord[] }>();
      for (const dir of articleDirs) {
        pageBuckets.set(dir, { active: [], deprecated: [] });
      }

      const wikiSources: ParsedRecord[] = [];
      const wikiDreams: ParsedRecord[] = [];
      const wikiDeprecated: ParsedRecord[] = [];

      for (const rec of allRecords) {
        if (rec.status === 'deprecated') {
          wikiDeprecated.push(rec);
        } else if (rec.kind === 'dream-learning') {
          wikiDreams.push(rec);
        } else {
          wikiSources.push(rec);
        }

        if (rec.articleDir !== '.') {
          let bucket = pageBuckets.get(rec.articleDir);
          if (!bucket) {
            bucket = { active: [], deprecated: [] };
            pageBuckets.set(rec.articleDir, bucket);
          }
          if (rec.status === 'deprecated') bucket.deprecated.push(rec);
          else bucket.active.push(rec);
        }
      }

      for (const [dir, bucket] of [...pageBuckets.entries()].sort(([a], [b]) => a.localeCompare(b))) {
        const manifest = path.join(colocatedMetaDir(wikiRoot, dir), 'META.md');
        const activeLines = bucket.active.map((rec) => formatRecordBullet(manifest, rec, false));
        const depLines = bucket.deprecated.map((rec) => formatRecordBullet(manifest, rec, false));
        const body: string[] = [
          `Wiki: ${link(manifest, wikiIndex, 'wiki sources')}`,
          '',
          '## Active',
          '',
          ...(activeLines.length ? activeLines : ['No page source history captured.']),
        ];
        if (depLines.length > 0) {
          body.push('', '## Deprecated', '', ...depLines);
        }
        await listing(wikiRoot, manifest, `Sources for ${entry.slug}:${dir}`, body);
      }

      const wikiBody: string[] = [
        '## Raw sources',
        '',
        ...(wikiSources.length
          ? wikiSources.map((rec) => formatRecordBullet(wikiIndex, rec, true))
          : ['No raw sources captured.']),
        '',
        '## Dream learnings',
        '',
        ...(wikiDreams.length
          ? wikiDreams.map((rec) => formatRecordBullet(wikiIndex, rec, true))
          : ['No dream learnings captured.']),
      ];
      if (wikiDeprecated.length > 0) {
        wikiBody.push(
          '',
          '## Deprecated',
          '',
          ...wikiDeprecated.map((rec) => formatRecordBullet(wikiIndex, rec, true)),
        );
      }
      const pageDirs = [...pageBuckets.keys()].sort((a, b) => a.localeCompare(b));
      wikiBody.push(
        '',
        '## Pages',
        '',
        ...(pageDirs.length
          ? pageDirs.map((dir) => `- ${link(wikiIndex, path.join(colocatedMetaDir(wikiRoot, dir), 'META.md'), dir)}`)
          : ['No article metadata manifests yet.']),
      );
      await listing(wikiRoot, wikiIndex, `Sources for ${entry.slug}`, wikiBody);

      if (localRecords.length > 0) {
        await updateLocalMetaManifests(wikiRoot, entry.slug, localRecords);
      }
      result.index_paths.push(wikiIndex);
      log.debug('reindexed colocated metadata', {
        wiki: entry.slug,
        pages: pageDirs.length,
        records: allRecords.length,
        deprecated: wikiDeprecated.length,
        warnings: result.warnings.length,
      });
    } catch (err) {
      result.errors.push(`${entry.slug}: ${String(err)}`);
    }
  }
  return result;
}

/** Create missing colocated `.meta/META.md` manifests for all directory articles in each wiki. */
export async function initMeta(entries: WikiTarget[]): Promise<MetaResult> {
  const result: MetaResult = { created: [], kept: [], index_paths: [], warnings: [], errors: [] };
  for (const entry of entries) {
    try {
      validateWikiSlug(entry.slug);
      const wikiRoot = await resolveWikiRoot(entry.path);
      const indexFiles = await articleIndexFiles(wikiRoot);
      const wikiIndex = path.join(colocatedMetaDir(wikiRoot), 'META.md');
      ((await seed(wikiRoot, wikiIndex, `Sources for ${entry.slug}`)) ? result.created : result.kept).push(wikiIndex);

      for (const rel of indexFiles) {
        const dir = articleDirFromPath(rel);
        if (dir === '.') continue;
        const manifest = path.join(colocatedMetaDir(wikiRoot, dir), 'META.md');
        ((await seed(wikiRoot, manifest, `Sources for ${entry.slug}:${dir}`)) ? result.created : result.kept).push(
          manifest,
        );
      }

      const indexed = await reindexMeta([entry]);
      result.index_paths.push(...indexed.index_paths);
      result.warnings.push(...indexed.warnings);
      result.errors.push(...indexed.errors);
      log.debug('initialized colocated metadata', {
        wiki: entry.slug,
        created: result.created.length,
        kept: result.kept.length,
      });
    } catch (err) {
      result.errors.push(`${entry.slug}: ${String(err)}`);
    }
  }
  result.index_paths = [...new Set(result.index_paths)];
  return result;
}

/** Allocate a new `YYYYMMDD-<slug>.md` metadata record under `<target-dir>/.meta/records/` and refresh indexes. */
export async function createMetaRecord(
  entry: WikiTarget,
  articleTarget: string | undefined,
  kind: string,
  body: string,
  opts?: CreateMetaRecordOptions,
): Promise<MetaRecordResult> {
  validateWikiSlug(entry.slug);
  const validShape = /^[a-z0-9][a-z0-9-]*$/i.test(kind);
  if (!validShape || (!opts?.allowCustomKind && !META_KINDS.includes(kind as MetaKind))) {
    throw new InvalidTargetError(kind, 'unknown metadata template');
  }

  const wikiRoot = await resolveWikiRoot(entry.path);
  let resolvedArticlePath: string | undefined;
  let articleDir = '.';
  let manifestPath: string;
  if (articleTarget !== undefined) {
    resolvedArticlePath = await resolveMetaArticleFile(entry, articleTarget);
    articleDir = articleDirFromPath(resolvedArticlePath);
    manifestPath = await ensureArticleMeta(entry, resolvedArticlePath);
  } else {
    manifestPath = await ensureWikiMeta(entry);
  }

  const capturedAt = new Date().toISOString();
  const title = opts?.title?.trim() || undefined;
  const metaDir = colocatedMetaDir(wikiRoot, articleDir);
  const recordsSubdir = isLocalMetaKind(kind) ? path.join(metaDir, 'local', 'records') : path.join(metaDir, 'records');
  const recordsDir = await checkedInRoot(wikiRoot, recordsSubdir);
  await fs.mkdir(recordsDir, { recursive: true });

  const header: Record<string, string> = {
    ...(title ? { title } : {}),
    kind,
    wiki: entry.slug,
    ...(resolvedArticlePath ? { article_path: resolvedArticlePath } : {}),
    captured_at: capturedAt,
  };
  const content = `---\n${stringify(header)}---\n${body}`;
  const { id, file } = await allocateRecordFile(wikiRoot, recordsDir, capturedAt, title ?? kind, content);

  const indexed = await reindexMeta([entry]);
  if (indexed.errors.length) {
    throw new DiffwikiError(
      `Record saved at ${file}, but indexing failed: ${indexed.errors.join('; ')}. Repair with: diffwiki meta reindex ${entry.slug}`,
    );
  }

  log.debug('created metadata record', { wiki: entry.slug, id, kind, target: resolvedArticlePath ?? entry.slug });
  return {
    id,
    path: file,
    target: resolvedArticlePath ? `${entry.slug}:${resolvedArticlePath}` : entry.slug,
    manifest_path: manifestPath,
    mirror_path: manifestPath,
    index_paths: indexed.index_paths,
  };
}

/**
 * Mark an existing metadata record as `status: deprecated` by patching ONLY its
 * YAML frontmatter, preserving the Markdown body byte-for-byte, then reindexing.
 */
export async function deprecateMetaRecord(
  entry: WikiTarget,
  recordRelPath: string,
  opts?: DeprecateMetaOptions,
): Promise<MetaRecordResult> {
  validateWikiSlug(entry.slug);
  const rel = recordRelPath.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!rel || /[\\\0]/.test(rel) || rel.split('/').some((p) => !p || p === '.' || p === '..')) {
    throw new InvalidTargetError(recordRelPath, 'invalid metadata record path');
  }
  const match = /^(?:(.+)\/)?\.meta\/(?:local\/)?records\/([^/]+)\.md$/.exec(rel);
  if (!match) {
    throw new InvalidTargetError(
      recordRelPath,
      'expected a path under .meta/records/<id>.md or .meta/local/records/<id>.md',
    );
  }
  const articleDir = match[1] ?? '.';
  const id = match[2];

  const wikiRoot = await resolveWikiRoot(entry.path);
  const file = await checkedInRoot(wikiRoot, path.resolve(wikiRoot, rel));
  let raw: string;
  try {
    raw = await fs.readFile(file, 'utf8');
  } catch (err) {
    if (missing(err)) throw new InvalidTargetError(recordRelPath, 'metadata record not found');
    throw err;
  }

  const fence = /^---(\r?\n)([\s\S]*?)\r?\n---(\r?\n|$)/.exec(raw);
  if (!fence) {
    throw new InvalidTargetError(recordRelPath, 'metadata record is missing YAML frontmatter');
  }
  const eol = fence[1];
  const doc = parseDocument(fence[2]);
  if (doc.errors.length) {
    throw new InvalidTargetError(recordRelPath, 'metadata record has invalid YAML frontmatter');
  }

  const data = doc.toJS() as Record<string, unknown>;
  if (!data || typeof data.kind !== 'string' || typeof data.captured_at !== 'string') {
    throw new InvalidTargetError(recordRelPath, 'metadata record header missing required kind or captured_at');
  }

  const deprecatedAt = new Date().toISOString();
  doc.set('status', 'deprecated');
  doc.set('deprecated_at', deprecatedAt);
  if (opts?.reason?.trim()) doc.set('deprecated_reason', opts.reason.trim());
  if (opts?.supersededBy?.trim()) doc.set('superseded_by', opts.supersededBy.trim());

  const yamlText = doc.toString().replace(/\r?\n$/, '');
  const exactBody = raw.slice(fence[0].length);
  const next = `---${eol}${yamlText}${eol}---${fence[3]}${exactBody}`;

  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(await checkedInRoot(wikiRoot, temporary), next, { flag: 'wx' });
    await checkedInRoot(wikiRoot, file);
    await fs.rename(temporary, file);
  } finally {
    await fs.rm(temporary, { force: true });
  }

  const indexed = await reindexMeta([entry]);
  if (indexed.errors.length) {
    throw new DiffwikiError(
      `Record deprecated at ${file}, but indexing failed: ${indexed.errors.join('; ')}. Repair with: diffwiki meta reindex ${entry.slug}`,
    );
  }

  const manifestPath = path.join(colocatedMetaDir(wikiRoot, articleDir), 'META.md');
  const articlePath = typeof data.article_path === 'string' ? data.article_path : undefined;
  log.debug('deprecated metadata record', {
    wiki: entry.slug,
    id,
    supersededBy: opts?.supersededBy,
    reason: opts?.reason,
  });
  return {
    id,
    path: file,
    target: articlePath ? `${entry.slug}:${articlePath}` : entry.slug,
    manifest_path: manifestPath,
    mirror_path: manifestPath,
    index_paths: indexed.index_paths,
  };
}

export const MetaService = defineService<MetaServiceDeps, MetaServiceApi>({
  name: 'meta',
  defaults: () => ({}),
  create: ({ logger }) => ({
    ensureWikiMeta: (entry) => ensureWikiMeta(entry),
    ensureArticleMeta: (entry, articlePath) => ensureArticleMeta(entry, articlePath),
    init: (entries) => initMeta(entries),
    reindex: (wikiOrEntries) => reindexMeta(wikiOrEntries),

    async createRecord(entry, target, kind, content, opts) {
      const rec = await createMetaRecord(entry, target, kind, content, opts);
      logger.debug('meta.record.created', { wiki: entry.slug, kind, path: rec.path });
      return rec;
    },

    async deprecateRecord(entry, recordRelPath, opts) {
      const rec = await deprecateMetaRecord(entry, recordRelPath, opts);
      logger.debug('meta.record.deprecated', { wiki: entry.slug, recordRelPath, supersededBy: opts?.supersededBy });
      return rec;
    },
  }),
});

// helpers ---------------------------------------------------------------------

const START = '<!-- diffwiki:meta:start -->';
const END = '<!-- diffwiki:meta:end -->';
const INDEX_RE = /^(index|readme)\.mdx?$/i;
const within = (root: string, file: string) => file === root || file.startsWith(root + path.sep);
const missing = (err: unknown) => (err as NodeJS.ErrnoException).code === 'ENOENT';

function validateWikiSlug(slug: string): void {
  if (!slug || slug.startsWith('.') || /[/\\\0]/.test(slug) || slug.toLowerCase() === 'meta.md') {
    throw new InvalidTargetError(slug, 'expected a wiki slug without path segments or reserved names');
  }
}

function articleDirFromPath(relPath: string): string {
  const dir = path.posix.dirname(relPath.replace(/\\/g, '/'));
  return dir === '.' || dir === '' ? '.' : dir;
}

async function resolveWikiRoot(wikiPath: string): Promise<string> {
  const abs = path.resolve(wikiPath);
  try {
    return await fs.realpath(abs);
  } catch (err) {
    if (missing(err)) return abs;
    throw err;
  }
}

async function resolveReindexTargets(wikiOrEntries?: string | WikiTarget[]): Promise<WikiTarget[]> {
  if (Array.isArray(wikiOrEntries)) return wikiOrEntries;
  if (typeof wikiOrEntries === 'string') {
    const found = await findWiki(wikiOrEntries);
    if (!found) throw new WikiNotFoundError(wikiOrEntries);
    return [found];
  }
  return listWikis();
}

/** Reject path escapes outside `wikiRoot` and reject any symlink inside `.meta/`. */
async function checkedInRoot(wikiRoot: string, target: string): Promise<string> {
  const root = await resolveWikiRoot(wikiRoot);
  const resolved = path.resolve(target);
  let absolute = resolved;
  if (!within(root, absolute)) {
    const rawRoot = path.resolve(wikiRoot);
    if (within(rawRoot, resolved)) {
      absolute = path.join(root, path.relative(rawRoot, resolved));
    } else {
      throw new InvalidTargetError(target, 'path escapes the wiki metadata root');
    }
  }
  const parts = path.relative(root, absolute).split(path.sep).filter(Boolean);
  let current = root;
  for (const part of parts) {
    current = path.join(current, part);
    try {
      if ((await fs.lstat(current)).isSymbolicLink()) {
        throw new DiffwikiError(`metadata path is a symlink: ${current}`);
      }
    } catch (err) {
      if (missing(err)) break;
      throw err;
    }
  }
  return absolute;
}

async function fileExists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function seed(wikiRoot: string, file: string, title: string): Promise<boolean> {
  const safe = await checkedInRoot(wikiRoot, file);
  await fs.mkdir(path.dirname(safe), { recursive: true });
  try {
    await fs.writeFile(safe, `# ${title}\n\n${START}\nNo source history captured.\n${END}\n`, { flag: 'wx' });
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw err;
  }
}

async function listing(wikiRoot: string, file: string, title: string, lines: string[]): Promise<void> {
  await seed(wikiRoot, file, title);
  const safe = await checkedInRoot(wikiRoot, file);
  const raw = await fs.readFile(safe, 'utf8');
  const block = `${START}\n${lines.length ? lines.join('\n') : 'No source history captured.'}\n${END}`;
  const start = raw.indexOf(START);
  const end = raw.indexOf(END, start);
  if (start >= 0 !== end >= 0) throw new DiffwikiError(`incomplete generated section in ${safe}`);
  const next = start >= 0 ? raw.slice(0, start) + block + raw.slice(end + END.length) : `${raw}\n${block}\n`;
  if (next === raw) return;
  const temporary = `${safe}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(await checkedInRoot(wikiRoot, temporary), next, { flag: 'wx' });
    await checkedInRoot(wikiRoot, safe);
    await fs.rename(temporary, safe);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

async function allocateRecordFile(
  wikiRoot: string,
  recordsDir: string,
  capturedAt: string,
  rawTitleOrKind: string,
  content: string,
): Promise<{ id: string; file: string }> {
  const ymd = capturedAt.slice(0, 10).replace(/-/g, '');
  const slug = slugify(rawTitleOrKind) || 'record';
  const baseId = `${ymd}-${slug}`;
  for (let suffix = 1; suffix < 10_000; suffix++) {
    const id = suffix === 1 ? baseId : `${baseId}-${suffix}`;
    const candidate = await checkedInRoot(wikiRoot, path.join(recordsDir, `${id}.md`));
    try {
      await fs.writeFile(candidate, content, { flag: 'wx' });
      return { id, file: candidate };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw err;
    }
  }
  throw new DiffwikiError(`unable to allocate unique metadata record filename for ${baseId}`);
}

async function articleIndexFiles(wikiRoot: string, rel = ''): Promise<string[]> {
  const out: string[] = [];
  const dir = rel ? path.join(wikiRoot, rel) : wikiRoot;
  const items = (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
  for (const item of items) {
    if (item.name.startsWith('.')) continue;
    const child = rel ? `${rel}/${item.name}` : item.name;
    if (item.isDirectory()) {
      out.push(...(await articleIndexFiles(wikiRoot, child)));
    } else if (item.isFile() && INDEX_RE.test(item.name)) {
      out.push(child);
    }
  }
  return out;
}

/** Discover every non-root article directory that has an index file or an existing `.meta/` directory. */
async function discoverArticleAndMetaDirs(wikiRoot: string, rel = ''): Promise<string[]> {
  const dirs = new Set<string>();
  const dir = rel ? path.join(wikiRoot, rel) : wikiRoot;
  let items: import('node:fs').Dirent[];
  try {
    items = (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
  } catch (err) {
    if (missing(err)) return [];
    throw err;
  }

  for (const item of items) {
    if (item.name === '.meta') {
      if (rel) dirs.add(rel);
      continue;
    }
    if (item.name.startsWith('.')) continue;
    const child = rel ? `${rel}/${item.name}` : item.name;
    if (item.isDirectory()) {
      for (const nested of await discoverArticleAndMetaDirs(wikiRoot, child)) {
        dirs.add(nested);
      }
    } else if (item.isFile() && INDEX_RE.test(item.name)) {
      if (rel) dirs.add(rel);
    }
  }
  return [...dirs].sort((a, b) => a.localeCompare(b));
}

async function collectAllRecords(
  wikiRoot: string,
  wikiSlug: string,
  articleDirs: string[],
  warnings: string[],
  tier: 'tracked' | 'local' = 'tracked',
): Promise<ParsedRecord[]> {
  const scopes = ['.', ...articleDirs];
  const parsed: ParsedRecord[] = [];
  for (const scopeDir of scopes) {
    const metaBase = colocatedMetaDir(wikiRoot, scopeDir);
    const recordsDir = tier === 'local' ? path.join(metaBase, 'local', 'records') : path.join(metaBase, 'records');
    let files: string[];
    try {
      await checkedInRoot(wikiRoot, recordsDir);
      files = (await fs.readdir(recordsDir)).filter((f) => f.endsWith('.md')).sort();
    } catch (err) {
      if (missing(err)) continue;
      throw err;
    }
    for (const fileName of files) {
      const file = await checkedInRoot(wikiRoot, path.join(recordsDir, fileName));
      try {
        const raw = await fs.readFile(file, 'utf8');
        const front = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw);
        if (!front) throw new Error('missing record header');
        const doc = parseDocument(front[1]);
        if (doc.errors.length) throw new Error('invalid YAML header');
        const data = doc.toJS() as Record<string, unknown>;
        const recordOwner = data?.wiki ?? data?.collection;
        if (
          !data ||
          typeof data.kind !== 'string' ||
          !/^[a-z0-9][a-z0-9-]*$/i.test(data.kind) ||
          recordOwner !== wikiSlug ||
          typeof data.captured_at !== 'string'
        ) {
          throw new Error('invalid kind, wiki, or capture time');
        }
        const articlePath =
          data.article_path === undefined ? undefined : validateMetaArticlePath(String(data.article_path));
        const status: MetaStatus = data.status === 'deprecated' ? 'deprecated' : 'active';
        parsed.push({
          id: fileName.replace(/\.md$/, ''),
          file,
          kind: data.kind,
          title: typeof data.title === 'string' && data.title.trim() ? data.title.trim() : undefined,
          articleDir: scopeDir,
          articlePath,
          status,
          supersededBy:
            typeof data.superseded_by === 'string' && data.superseded_by.trim() ? data.superseded_by.trim() : undefined,
          deprecatedReason:
            typeof data.deprecated_reason === 'string' && data.deprecated_reason.trim()
              ? data.deprecated_reason.trim()
              : undefined,
        });
      } catch (err) {
        warnings.push(`${file}: ${String(err)}`);
      }
    }
  }
  return parsed;
}

async function updateLocalMetaManifests(
  wikiRoot: string,
  wikiSlug: string,
  localRecords: ParsedRecord[],
): Promise<void> {
  const wikiLocalManifest = path.join(colocatedMetaDir(wikiRoot), 'local', 'META.md');
  const byDir = new Map<string, ParsedRecord[]>();
  for (const rec of localRecords) {
    if (rec.articleDir !== '.') {
      const list = byDir.get(rec.articleDir) ?? [];
      list.push(rec);
      byDir.set(rec.articleDir, list);
    }
  }
  for (const [dir, recs] of [...byDir.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const manifest = path.join(colocatedMetaDir(wikiRoot, dir), 'local', 'META.md');
    const active = recs.filter((r) => r.status !== 'deprecated').map((r) => formatRecordBullet(manifest, r, false));
    const dep = recs.filter((r) => r.status === 'deprecated').map((r) => formatRecordBullet(manifest, r, false));
    const body = ['## Active', '', ...(active.length ? active : ['No local source logs captured.'])];
    if (dep.length > 0) body.push('', '## Deprecated', '', ...dep);
    await listing(wikiRoot, manifest, `Local sources for ${wikiSlug}:${dir}`, body);
  }
  const activeAll = localRecords
    .filter((r) => r.status !== 'deprecated')
    .map((r) => formatRecordBullet(wikiLocalManifest, r, true));
  const depAll = localRecords
    .filter((r) => r.status === 'deprecated')
    .map((r) => formatRecordBullet(wikiLocalManifest, r, true));
  const wikiBody = ['## Local logs', '', ...(activeAll.length ? activeAll : ['No local source logs captured.'])];
  if (depAll.length > 0) wikiBody.push('', '## Deprecated', '', ...depAll);
  await listing(wikiRoot, wikiLocalManifest, `Local sources for ${wikiSlug}`, wikiBody);
}

function formatRecordBullet(fromFile: string, rec: ParsedRecord, includeScope: boolean): string {
  const baseLabel = rec.title ? `${rec.kind} · ${rec.id} (${rec.title})` : `${rec.kind} · ${rec.id}`;
  const scope = includeScope ? (rec.articleDir === '.' ? ' — wiki' : ` — \`${rec.articleDir}\``) : '';
  const details: string[] = [];
  if (rec.status === 'deprecated' && rec.supersededBy) {
    const targetFile = path.resolve(path.dirname(rec.file), rec.supersededBy);
    details.push(`superseded by ${link(fromFile, targetFile, rec.supersededBy)}`);
  }
  if (rec.status === 'deprecated' && rec.deprecatedReason) {
    details.push(rec.deprecatedReason);
  }
  const suffix = details.length ? ` (${details.join('; ')})` : '';
  return `- ${link(fromFile, rec.file, baseLabel)}${scope}${suffix}`;
}

function link(from: string, to: string, label: string): string {
  const href = path.relative(path.dirname(from), to).split(path.sep).map(encodeURIComponent).join('/');
  return `[${label
    .replaceAll('[', '')
    .replaceAll(']', '')
    .replace(/[\r\n]/g, '')}](${href})`;
}
