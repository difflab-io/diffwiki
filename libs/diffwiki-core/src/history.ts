import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { parseDocument } from 'yaml';
import { InvalidTargetError, WikiNotFoundError } from './errors';
import { defaultCommandRunner, type CommandRunner } from './forge';
import { parseArticle } from './frontmatter';
import { gitLsTree, gitRevParse, gitShow } from '@diffwiki/tsutils/server/gitx';
import { createLibLogger } from '@diffwiki/tsutils/logx';
import { defineService, type BaseServiceDeps, type ServiceInstance } from '@diffwiki/tsutils/service';
import { renderArticle } from './render';
import type {
  ListingEntry,
  LocalGraph,
  MetaRecordSnapshot,
  PageData,
  PageMetaChange,
  PageRevisionSnapshot,
  PageRevisionSummary,
  WikiEntry,
} from './types';
import { findWiki } from './wikis';

// types -----------------------------------------------------------------------

export interface ListPageHistoryOptions {
  ref?: string;
  limit?: number;
  runner?: CommandRunner;
}

export interface ReadPageRevisionOptions {
  ref?: string;
  runner?: CommandRunner;
}

export interface ReadPageAtRefOptions {
  localGraph?: LocalGraph;
  runner?: CommandRunner;
}

export interface ReadPageMetaOptions {
  ref?: string;
  allowDiskFallback?: boolean;
  artifactQuery?: string;
  runner?: CommandRunner;
}

export interface ReadPageMetaArtifactOptions {
  ref?: string;
  allowDiskFallback?: boolean;
  runner?: CommandRunner;
}

export interface MetaArtifactData {
  bytes: Uint8Array;
  contentType: string;
  fileName: string;
  fromDisk?: boolean;
}

export interface PageMetaRecordsResult {
  records: MetaRecordSnapshot[];
  ref?: string;
  fromDisk?: boolean;
}

export interface HistoryServiceDeps extends BaseServiceDeps {
  readonly runner: CommandRunner;
}

export type HistoryServiceApi = ServiceInstance<typeof HistoryService>;

// api -------------------------------------------------------------------------

const log = createLibLogger('diffwiki', 'history');
const SHA_RE = /^[0-9a-f]{7,40}$/i;
const INDEX_RE = /^(index|readme)\.mdx?$/i;
const COMMIT_SEP = '\x1e';
const FIELD_SEP = '\x1f';

const revisionSnapshotCache = new Map<string, PageRevisionSnapshot>();

/** Clear the in-memory immutable SHA revision snapshot cache (primarily for tests). */
export function invalidateHistoryCache(): void {
  revisionSnapshotCache.clear();
}

/**
 * Resolve the authoritative published Git ref for a wiki (`origin/<defaultBranch>`
 * -> `<defaultBranch>` -> `HEAD`), or undefined when the repo has no commits.
 */
export async function resolvePublishedRef(
  entry: Pick<WikiEntry, 'repoRoot' | 'source'>,
  runner: CommandRunner = defaultCommandRunner,
): Promise<string | undefined> {
  const base = entry.source.defaultBranch ?? 'main';
  const candidates = entry.source.remoteUrl
    ? [`refs/remotes/origin/${base}`, `refs/heads/${base}`, 'HEAD']
    : [`refs/heads/${base}`, 'refs/heads/main', 'refs/heads/master', 'HEAD'];
  for (const ref of candidates) {
    if (await gitRevParse(entry.repoRoot, ref, runner)) return ref;
  }
  return undefined;
}

/**
 * List commit history for a directory article across renames using single-file
 * `git log --follow --name-only` without touching the working directory.
 */
export async function listPageHistory(
  wiki: string,
  slug: string,
  opts?: ListPageHistoryOptions,
): Promise<PageRevisionSummary[]> {
  const entry = await findWiki(wiki);
  if (!entry) throw new WikiNotFoundError(wiki);
  const cleanSlug = normaliseSlug(slug);
  const runner = opts?.runner ?? defaultCommandRunner;
  const target = await resolveArticleRefAndIndex(entry, cleanSlug, opts?.ref, runner);
  if (!target) return [];

  const limit = Math.max(1, Math.min(200, opts?.limit ?? 50));
  const fetchLimit = Math.min(250, limit + 30);
  const format = `${COMMIT_SEP}%H${FIELD_SEP}%h${FIELD_SEP}%an${FIELD_SEP}%ae${FIELD_SEP}%aI${FIELD_SEP}%s`;
  const res = await runner(
    'git',
    [
      '-c',
      'core.quotepath=false',
      'log',
      '--follow',
      '--name-status',
      `--format=${format}`,
      '-n',
      String(fetchLimit),
      target.ref,
      '--',
      target.indexRel,
    ],
    { cwd: entry.repoRoot },
  );
  if (res.exitCode !== 0 || !res.stdout.trim()) return [];

  const blocks = res.stdout.split(COMMIT_SEP).filter((b) => b.trim().length > 0);
  const summaries: PageRevisionSummary[] = [];
  for (const block of blocks) {
    if (summaries.length >= limit) break;
    const item = await parseHistoryCommitBlock(block, entry.repoRoot, target.indexRel, runner);
    if (item) summaries.push(item);
  }

  log.debug('listed page history', { wiki, slug: cleanSlug, ref: target.ref, count: summaries.length });
  return summaries;
}

/**
 * Read a historical snapshot of a page and its colocated tracked `.meta/records/`
 * at an exact Git commit SHA without touching the working tree. Memoized by SHA.
 */
export async function readPageRevision(
  wiki: string,
  slug: string,
  sha: string,
  opts?: ReadPageRevisionOptions,
): Promise<PageRevisionSnapshot | null> {
  if (!SHA_RE.test(sha.trim())) {
    throw new InvalidTargetError(sha, 'expected a 7 to 40 character hexadecimal Git commit SHA');
  }
  const entry = await findWiki(wiki);
  if (!entry) throw new WikiNotFoundError(wiki);
  const cleanSlug = normaliseSlug(slug);
  const runner = opts?.runner ?? defaultCommandRunner;

  const fullSha = await gitRevParse(entry.repoRoot, `${sha.trim()}^{commit}`, runner);
  if (!fullSha) return null;

  const cacheKey = `${entry.repoRoot}:${cleanSlug}:${fullSha}`;
  const cached = revisionSnapshotCache.get(cacheKey);
  if (cached) return cached;

  const located = await resolveRevisionTarget(entry, wiki, cleanSlug, fullSha, opts?.ref, runner);
  if (!located) return null;

  const rawMarkdown = await gitShow(entry.repoRoot, fullSha, located.indexRel, runner);
  if (rawMarkdown === undefined) return null;

  const snapshot = await buildRevisionSnapshot(entry, wiki, cleanSlug, fullSha, located.revision, rawMarkdown, runner);
  if (!snapshot.fromLegacyDisk) revisionSnapshotCache.set(cacheKey, snapshot);
  return snapshot;
}

/**
 * Read provenance metadata records for an article at an explicit Git ref (e.g. a
 * draft/learning branch) or for the current page, falling back to on-disk
 * `.meta/records/*.md` for uncommitted local drafts and legacy pre-DIFF-402 wikis.
 */
export async function readPageMetaRecords(
  wiki: string,
  slug: string,
  opts?: ReadPageMetaOptions,
): Promise<PageMetaRecordsResult> {
  const entry = await findWiki(wiki);
  if (!entry) throw new WikiNotFoundError(wiki);
  const cleanSlug = normaliseSlug(slug);
  const runner = opts?.runner ?? defaultCommandRunner;
  const allowDisk = opts?.allowDiskFallback ?? !opts?.ref;

  const gitResult = opts?.ref
    ? await readMetaAtExplicitRef(entry, cleanSlug, opts.ref, opts.artifactQuery, runner)
    : await readMetaAtPublishedOrHead(entry, cleanSlug, opts?.artifactQuery, runner);

  if (gitResult.records.length > 0 || !allowDisk) return gitResult;
  return readDiskMetaFallback(entry, cleanSlug, opts?.ref ?? gitResult.ref, opts?.artifactQuery, gitResult);
}

/**
 * Read a Git-tracked binary or text artifact from `<slug>/.meta/artifacts/<artifactPath>`
 * at a commit ref (checkout-free) or from disk for uncommitted drafts.
 */
export async function readPageMetaArtifact(
  wiki: string,
  slug: string,
  artifactPath: string,
  opts?: ReadPageMetaArtifactOptions,
): Promise<MetaArtifactData | null> {
  const entry = await findWiki(wiki);
  if (!entry) throw new WikiNotFoundError(wiki);
  const cleanSlug = normaliseSlug(slug);
  const cleanArtifact = normaliseArtifactPath(artifactPath);
  const runner = opts?.runner ?? defaultCommandRunner;
  const allowDisk = opts?.allowDiskFallback ?? !opts?.ref;

  const gitBytes = await readGitMetaArtifact(entry, cleanSlug, cleanArtifact, opts?.ref, runner);
  if (gitBytes) return buildMetaArtifactData(gitBytes, cleanArtifact, false);

  if (allowDisk) {
    const diskBytes = await readDiskMetaArtifact(entry.path, cleanSlug, cleanArtifact);
    if (diskBytes) return buildMetaArtifactData(diskBytes, cleanArtifact, true);
  }
  return null;
}

/**
 * Checkout-free page reader at any Git ref (`main`, `origin/main`, `user/<name>`,
 * `learning/<topic>`, or a commit SHA). Never switches branches or modifies disk.
 */
export async function readPageAtRef(
  wiki: string,
  slug: string,
  ref: string,
  opts?: ReadPageAtRefOptions,
): Promise<PageData | null> {
  const entry = await findWiki(wiki);
  if (!entry) return null;
  const cleanSlug = normaliseSlug(slug);
  const runner = opts?.runner ?? defaultCommandRunner;

  const resolvedSha = await gitRevParse(entry.repoRoot, ref, runner);
  if (!resolvedSha) return null;

  const indexRel = await resolveIndexPathAtRef(entry, cleanSlug, resolvedSha, runner);
  if (indexRel) {
    return readDocPageAtRef(entry, wiki, cleanSlug, resolvedSha, indexRel, opts?.localGraph, runner);
  }
  return readListingPageAtRef(entry, cleanSlug, resolvedSha, runner);
}

export const HistoryService = defineService({
  name: 'history',
  defaults: (): HistoryServiceDeps => ({
    runner: defaultCommandRunner,
  }),
  create: ({ deps, logger }) => ({
    invalidateCache() {
      invalidateHistoryCache();
      logger.debug('history.cache.invalidated');
    },

    resolvePublishedRef: (entry: Pick<WikiEntry, 'repoRoot' | 'source'>) => resolvePublishedRef(entry, deps.runner),

    async listHistory(wiki: string, slug: string, opts?: ListPageHistoryOptions) {
      const revisions = await listPageHistory(wiki, slug, { runner: deps.runner, ...opts });
      logger.debug('history.listed', { wiki, slug, count: revisions.length });
      return revisions;
    },

    async readRevision(wiki: string, slug: string, sha: string, opts?: ReadPageRevisionOptions) {
      const snap = await readPageRevision(wiki, slug, sha, { runner: deps.runner, ...opts });
      logger.debug('history.revision.read', {
        wiki,
        slug,
        sha,
        found: snap !== null,
        metaCount: snap?.metaRecords.length ?? 0,
      });
      return snap;
    },

    async readMetaRecords(wiki: string, slug: string, opts?: ReadPageMetaOptions) {
      const res = await readPageMetaRecords(wiki, slug, { runner: deps.runner, ...opts });
      logger.debug('history.meta.read', {
        wiki,
        slug,
        ref: res.ref,
        count: res.records.length,
        fromDisk: res.fromDisk,
      });
      return res;
    },

    async readMetaArtifact(wiki: string, slug: string, artifactPath: string, opts?: ReadPageMetaArtifactOptions) {
      const artifact = await readPageMetaArtifact(wiki, slug, artifactPath, { runner: deps.runner, ...opts });
      logger.debug('history.artifact.read', {
        wiki,
        slug,
        artifactPath,
        found: artifact !== null,
        bytes: artifact?.bytes.byteLength ?? 0,
      });
      return artifact;
    },

    async readAtRef(wiki: string, slug: string, ref: string, opts?: ReadPageAtRefOptions) {
      const page = await readPageAtRef(wiki, slug, ref, { runner: deps.runner, ...opts });
      logger.debug('history.page_at_ref.read', { wiki, slug, ref, found: page !== null });
      return page;
    },
  }),
});

// helpers ---------------------------------------------------------------------

function isDirectoryIndexFile(filePath: string): boolean {
  return /(?:^|\/)(?:index|readme)\.mdx?$/i.test(filePath);
}

function defaultSlugTitle(cleanSlug: string, fallback: string): string {
  return cleanSlug ? (cleanSlug.split('/').pop() ?? cleanSlug) : fallback;
}

async function resolveArticleRefAndIndex(
  entry: Pick<WikiEntry, 'repoRoot' | 'subPath' | 'source'>,
  cleanSlug: string,
  explicitRef: string | undefined,
  runner: CommandRunner,
): Promise<{ ref: string; indexRel: string } | undefined> {
  const ref = explicitRef ?? (await resolvePublishedRef(entry, runner));
  if (!ref) return undefined;
  const direct = await resolveIndexPathAtRef(entry, cleanSlug, ref, runner);
  if (direct) return { ref, indexRel: direct };
  if (explicitRef || ref === 'HEAD') return undefined;
  if (!(await gitRevParse(entry.repoRoot, 'HEAD', runner))) return undefined;
  const headIndex = await resolveIndexPathAtRef(entry, cleanSlug, 'HEAD', runner);
  return headIndex ? { ref: 'HEAD', indexRel: headIndex } : undefined;
}

async function parseHistoryCommitBlock(
  block: string,
  repoRoot: string,
  fallbackFile: string,
  runner: CommandRunner,
): Promise<PageRevisionSummary | undefined> {
  const lines = block.split(/\r?\n/).filter((l) => l.length > 0);
  const header = lines[0];
  if (!header) return undefined;
  const [sha, shortSha, authorName = '', authorEmail = '', date = '', subject = ''] = header.split(FIELD_SEP);
  if (!sha || !shortSha) return undefined;

  const statusLine = lines.slice(1).find((l) => l.trim().length > 0);
  const parsed = parseNameStatusLine(statusLine, fallbackFile);
  if (parsed.status === 'R100' && (await isPureRenameWithoutMetaChanges(repoRoot, sha, parsed, runner))) {
    return undefined;
  }

  const historicalDir = dirnamePosix(parsed.filePath);
  const metaChanged = isDirectoryIndexFile(parsed.filePath)
    ? await listMetaChangesInCommit(repoRoot, sha, historicalDir, runner)
    : [];
  const prNumber = extractPrNumber(subject);
  return {
    sha,
    shortSha,
    authorName,
    authorEmail,
    date,
    subject,
    ...(prNumber !== undefined ? { prNumber } : {}),
    historicalDir,
    historicalFile: parsed.filePath,
    metaChanged,
  };
}

function parseNameStatusLine(
  line: string | undefined,
  fallbackFile: string,
): { status: string; oldPath?: string; filePath: string } {
  if (!line) return { status: 'M', filePath: fallbackFile };
  const parts = line.split('\t').map((p) => p.trim());
  if (parts.length >= 3 && /^[RC]\d*$/.test(parts[0] ?? '')) {
    return { status: parts[0]!, oldPath: parts[1], filePath: parts[2]! };
  }
  if (parts.length >= 2 && parts[1]) {
    return { status: parts[0] ?? 'M', filePath: parts[1] };
  }
  return { status: 'M', filePath: parts[0] || fallbackFile };
}

async function isPureRenameWithoutMetaChanges(
  repoRoot: string,
  sha: string,
  parsed: { oldPath?: string; filePath: string },
  runner: CommandRunner,
): Promise<boolean> {
  if (!isDirectoryIndexFile(parsed.filePath)) return true;
  const newDir = dirnamePosix(parsed.filePath);
  const newRecordsRel = newDir === '.' || newDir === '' ? '.meta/records' : `${newDir}/.meta/records`;
  const newTree = await gitRevParse(repoRoot, `${sha}:${newRecordsRel}`, runner);

  if (!parsed.oldPath || !isDirectoryIndexFile(parsed.oldPath)) {
    return newTree === undefined;
  }
  const oldDir = dirnamePosix(parsed.oldPath);
  const oldRecordsRel = oldDir === '.' || oldDir === '' ? '.meta/records' : `${oldDir}/.meta/records`;
  const oldTree = await gitRevParse(repoRoot, `${sha}^:${oldRecordsRel}`, runner);
  return oldTree === newTree;
}

async function resolveRevisionTarget(
  entry: Pick<WikiEntry, 'repoRoot' | 'subPath'>,
  wiki: string,
  cleanSlug: string,
  fullSha: string,
  ref: string | undefined,
  runner: CommandRunner,
): Promise<{ revision: PageRevisionSummary; indexRel: string } | undefined> {
  const history = await listPageHistory(wiki, cleanSlug, { ref, limit: 200, runner });
  const fromHistory = history.find((item) => item.sha === fullSha);
  if (fromHistory) {
    const indexRel =
      fromHistory.historicalFile ??
      (await resolveIndexPathInDirAtRef(entry.repoRoot, fromHistory.historicalDir, fullSha, runner));
    return indexRel ? { revision: fromHistory, indexRel } : undefined;
  }
  const indexRel = await resolveIndexPathAtRef(entry, cleanSlug, fullSha, runner);
  if (!indexRel) return undefined;
  const revision = await readSingleCommitSummary(entry.repoRoot, fullSha, dirnamePosix(indexRel), runner);
  return revision ? { revision, indexRel } : undefined;
}

async function buildRevisionSnapshot(
  entry: Pick<WikiEntry, 'repoRoot' | 'path' | 'slug' | 'subPath' | 'title'>,
  wiki: string,
  cleanSlug: string,
  fullSha: string,
  revision: PageRevisionSummary,
  rawMarkdown: string,
  runner: CommandRunner,
): Promise<PageRevisionSnapshot> {
  const parsed = parseArticle(rawMarkdown);
  const title = parsed.title?.trim() || defaultSlugTitle(cleanSlug, entry.title ?? wiki);
  const isIndex = !revision.historicalFile || isDirectoryIndexFile(revision.historicalFile);
  const { html, toc } = await renderArticle(parsed.body, { wiki: entry.slug, slug: cleanSlug, isIndex });
  const { metaRecords, fromLegacyDisk } = await readRevisionMeta(entry, cleanSlug, fullSha, revision, runner);
  return {
    revision,
    rawMarkdown,
    doc: {
      wiki: entry.slug,
      slug: cleanSlug,
      title,
      tags: parsed.tags,
      ...(parsed.audience === 'private' ? { audience: parsed.audience } : {}),
      ...(parsed.status === 'draft' ? { status: parsed.status } : {}),
      html,
      toc,
      path: `/${entry.slug}${cleanSlug ? `/${cleanSlug}` : ''}`,
      updated: revision.date,
      graph: { focus: `${entry.slug}/${cleanSlug}`, nodes: [], edges: [] },
    },
    metaRecords,
    ...(fromLegacyDisk ? { fromLegacyDisk: true } : {}),
  };
}

async function readDiskMetaFallback(
  entry: Pick<WikiEntry, 'path' | 'slug' | 'subPath'>,
  cleanSlug: string,
  fallbackRef: string | undefined,
  artifactQuery: string | undefined,
  emptyResult: PageMetaRecordsResult,
): Promise<PageMetaRecordsResult> {
  // Supports both uncommitted local drafts and temporary legacy pre-DIFF-402 gitignored `.meta/records/`.
  // TODO(DIFF-402): Narrow disk fallback strictly to uncommitted personal drafts once legacy wikis migrate.
  const diskRecords = await readLegacyDiskMetaRecords(entry, cleanSlug, artifactQuery);
  if (diskRecords.length === 0) return emptyResult;
  return { records: diskRecords, ref: fallbackRef ?? 'local', fromDisk: true };
}

async function readRevisionMeta(
  entry: Pick<WikiEntry, 'repoRoot' | 'path' | 'slug' | 'subPath'>,
  cleanSlug: string,
  fullSha: string,
  revision: PageRevisionSummary,
  runner: CommandRunner,
): Promise<{ metaRecords: MetaRecordSnapshot[]; fromLegacyDisk: boolean }> {
  const revArtifactQuery = `?rev=${encodeURIComponent(fullSha)}`;
  const isDirArticle = !revision.historicalFile || isDirectoryIndexFile(revision.historicalFile);
  const gitRecords = isDirArticle
    ? await readMetaRecordsAtCommit(
        entry.repoRoot,
        entry.slug,
        cleanSlug,
        fullSha,
        revision.historicalDir,
        revision.metaChanged,
        runner,
        revArtifactQuery,
      )
    : [];
  if (gitRecords.length > 0) return { metaRecords: gitRecords, fromLegacyDisk: false };

  // TODO(DIFF-402): Remove legacy on-disk `.meta/records/` fallback once pre-DIFF-402 wikis migrate.
  const headSha = await gitRevParse(entry.repoRoot, 'HEAD', runner);
  if (headSha !== fullSha) return { metaRecords: [], fromLegacyDisk: false };
  const diskRecords = await readLegacyDiskMetaRecords(entry, cleanSlug, revArtifactQuery);
  return { metaRecords: diskRecords, fromLegacyDisk: diskRecords.length > 0 };
}

async function readMetaAtExplicitRef(
  entry: Pick<WikiEntry, 'repoRoot' | 'slug' | 'subPath'>,
  cleanSlug: string,
  ref: string,
  artifactQuery: string | undefined,
  runner: CommandRunner,
): Promise<PageMetaRecordsResult> {
  const fullSha = await gitRevParse(entry.repoRoot, ref, runner);
  if (!fullSha) return { records: [], ref };
  const dirRel = joinSubPath(entry.subPath, cleanSlug);
  const records = await readMetaRecordsAtCommit(
    entry.repoRoot,
    entry.slug,
    cleanSlug,
    fullSha,
    dirRel,
    [],
    runner,
    artifactQuery,
  );
  return { records, ref: fullSha.slice(0, 7) };
}

async function readMetaAtPublishedOrHead(
  entry: Pick<WikiEntry, 'repoRoot' | 'slug' | 'subPath' | 'source'>,
  cleanSlug: string,
  artifactQuery: string | undefined,
  runner: CommandRunner,
): Promise<PageMetaRecordsResult> {
  const target = await resolveArticleRefAndIndex(entry, cleanSlug, undefined, runner);
  if (!target) return { records: [] };
  const fullSha = await gitRevParse(entry.repoRoot, target.ref, runner);
  if (!fullSha) return { records: [] };
  const records = await readMetaRecordsAtCommit(
    entry.repoRoot,
    entry.slug,
    cleanSlug,
    fullSha,
    dirnamePosix(target.indexRel),
    [],
    runner,
    artifactQuery,
  );
  return { records, ref: fullSha.slice(0, 7) };
}

async function readGitMetaArtifact(
  entry: Pick<WikiEntry, 'repoRoot' | 'subPath' | 'source'>,
  cleanSlug: string,
  cleanArtifact: string,
  explicitRef: string | undefined,
  runner: CommandRunner,
): Promise<Uint8Array | undefined> {
  const dirRel = joinSubPath(entry.subPath, cleanSlug);
  const repoRel =
    dirRel === '.' || dirRel === '' ? `.meta/artifacts/${cleanArtifact}` : `${dirRel}/.meta/artifacts/${cleanArtifact}`;
  const gitRef = explicitRef ?? (await resolvePublishedRef(entry, runner)) ?? 'HEAD';
  const fullSha = await gitRevParse(entry.repoRoot, gitRef, runner);
  return fullSha ? gitShowBuffer(entry.repoRoot, fullSha, repoRel) : undefined;
}

function buildMetaArtifactData(bytes: Uint8Array, cleanArtifact: string, fromDisk: boolean): MetaArtifactData {
  return {
    bytes,
    contentType: mimeForArtifact(cleanArtifact),
    fileName: path.posix.basename(cleanArtifact),
    ...(fromDisk ? { fromDisk: true } : {}),
  };
}

async function readDocPageAtRef(
  entry: Pick<WikiEntry, 'repoRoot' | 'slug' | 'title'>,
  wiki: string,
  cleanSlug: string,
  resolvedSha: string,
  indexRel: string,
  localGraph: LocalGraph | undefined,
  runner: CommandRunner,
): Promise<PageData | null> {
  const raw = await gitShow(entry.repoRoot, resolvedSha, indexRel, runner);
  if (raw === undefined) return null;
  const parsed = parseArticle(raw);
  const title = parsed.title?.trim() || defaultSlugTitle(cleanSlug, entry.title ?? wiki);
  const { html, toc } = await renderArticle(parsed.body, { wiki: entry.slug, slug: cleanSlug, isIndex: true });
  const timestamps = await refFileTimestamps(entry.repoRoot, resolvedSha, indexRel, runner);
  return {
    kind: 'doc',
    wiki: entry.slug,
    slug: cleanSlug,
    title,
    tags: parsed.tags,
    ...(parsed.audience === 'private' ? { audience: parsed.audience } : {}),
    ...(parsed.status === 'draft' ? { status: parsed.status } : {}),
    html,
    toc,
    path: `/${entry.slug}${cleanSlug ? `/${cleanSlug}` : ''}`,
    created: timestamps.created,
    updated: timestamps.updated,
    graph: localGraph ?? { focus: `${entry.slug}/${cleanSlug}`, nodes: [], edges: [] },
  };
}

async function readListingPageAtRef(
  entry: Pick<WikiEntry, 'repoRoot' | 'slug' | 'subPath' | 'title'>,
  cleanSlug: string,
  resolvedSha: string,
  runner: CommandRunner,
): Promise<PageData | null> {
  const dirRel = joinSubPath(entry.subPath, cleanSlug);
  const visibleChildren = (await gitLsTree(entry.repoRoot, resolvedSha, { dirPath: dirRel, runner })).filter(
    (name) => !name.startsWith('.'),
  );
  if (visibleChildren.length === 0) return null;

  const entries: ListingEntry[] = [];
  for (const name of visibleChildren.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))) {
    const child = await readListingChildAtRef(entry, cleanSlug, name, resolvedSha, runner);
    if (child) entries.push(child);
  }
  if (entries.length === 0) return null;
  return {
    kind: 'listing',
    wiki: entry.slug,
    slug: cleanSlug,
    title: defaultSlugTitle(cleanSlug, entry.title ?? entry.slug),
    entries,
  };
}

async function readListingChildAtRef(
  entry: Pick<WikiEntry, 'repoRoot' | 'slug' | 'subPath'>,
  cleanSlug: string,
  name: string,
  resolvedSha: string,
  runner: CommandRunner,
): Promise<ListingEntry | undefined> {
  const childSlug = cleanSlug ? `${cleanSlug}/${name}` : name;
  const childIndex = await resolveIndexPathAtRef(entry, childSlug, resolvedSha, runner);
  const childDirRel = joinSubPath(entry.subPath, childSlug);
  const grandChildren = (await gitLsTree(entry.repoRoot, resolvedSha, { dirPath: childDirRel, runner })).filter(
    (n) => !n.startsWith('.') && !INDEX_RE.test(n),
  );
  if (!childIndex && grandChildren.length === 0) return undefined;
  let title = name;
  if (childIndex) {
    const childRaw = await gitShow(entry.repoRoot, resolvedSha, childIndex, runner);
    const parsedTitle = childRaw ? parseArticle(childRaw).title?.trim() : undefined;
    if (parsedTitle) title = parsedTitle;
  }
  return { name, title, path: `/${entry.slug}/${childSlug}`, isDir: grandChildren.length > 0 };
}

function normaliseSlug(slug: string): string {
  const cleaned = slug.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const segs = cleaned.split('/').filter(Boolean);
  if (segs.some((s) => s === '.' || s === '..' || s.startsWith('.'))) {
    throw new InvalidTargetError(slug, 'path traversal or dot-prefixed segment detected');
  }
  return segs.join('/');
}

function joinSubPath(subPath: string, slug: string): string {
  const base = subPath === '.' ? '' : subPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!base) return slug || '.';
  if (!slug) return base;
  return `${base}/${slug}`;
}

function dirnamePosix(relPath: string): string {
  const dir = path.posix.dirname(relPath.replace(/\\/g, '/'));
  return dir === '' ? '.' : dir;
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

async function resolveIndexPathAtRef(
  entry: Pick<WikiEntry, 'repoRoot' | 'subPath'>,
  slug: string,
  ref: string,
  runner: CommandRunner,
): Promise<string | undefined> {
  const dirRel = joinSubPath(entry.subPath, slug);
  return resolveIndexPathInDirAtRef(entry.repoRoot, dirRel, ref, runner);
}

async function resolveIndexPathInDirAtRef(
  repoRoot: string,
  dirRel: string,
  ref: string,
  runner: CommandRunner,
): Promise<string | undefined> {
  const names = await gitLsTree(repoRoot, ref, { dirPath: dirRel, runner });
  const idx = pickIndexFile(names);
  if (!idx) return undefined;
  return dirRel === '.' || dirRel === '' ? idx : `${dirRel}/${idx}`;
}

async function listMetaChangesInCommit(
  repoRoot: string,
  sha: string,
  historicalDir: string,
  runner: CommandRunner,
): Promise<PageMetaChange[]> {
  const recordsPrefix =
    historicalDir === '.' || historicalDir === '' ? '.meta/records' : `${historicalDir}/.meta/records`;
  const res = await runner(
    'git',
    ['diff-tree', '--no-commit-id', '-r', '--name-status', '--root', sha, '--', recordsPrefix],
    { cwd: repoRoot },
  );
  if (res.exitCode !== 0 || !res.stdout.trim()) return [];
  const changes: PageMetaChange[] = [];
  for (const line of res.stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split('\t');
    const rawStatus = parts[0]?.[0];
    const filePath = parts[parts.length - 1];
    if (!filePath || !filePath.endsWith('.md')) continue;
    const status: 'A' | 'M' | 'D' = rawStatus === 'A' ? 'A' : rawStatus === 'D' ? 'D' : 'M';
    changes.push({ path: filePath, status });
  }
  return changes;
}

async function readSingleCommitSummary(
  repoRoot: string,
  fullSha: string,
  historicalDir: string,
  runner: CommandRunner,
): Promise<PageRevisionSummary | undefined> {
  const format = `%H${FIELD_SEP}%h${FIELD_SEP}%an${FIELD_SEP}%ae${FIELD_SEP}%aI${FIELD_SEP}%s`;
  const res = await runner('git', ['show', '-s', `--format=${format}`, fullSha], { cwd: repoRoot });
  if (res.exitCode !== 0 || !res.stdout.trim()) return undefined;
  const [sha, shortSha, authorName, authorEmail, date, subject] = res.stdout.trim().split(FIELD_SEP);
  if (!sha || !shortSha) return undefined;
  const metaChanged = await listMetaChangesInCommit(repoRoot, sha, historicalDir, runner);
  const prNumber = extractPrNumber(subject ?? '');
  return {
    sha,
    shortSha,
    authorName: authorName ?? '',
    authorEmail: authorEmail ?? '',
    date: date ?? '',
    subject: subject ?? '',
    ...(prNumber !== undefined ? { prNumber } : {}),
    historicalDir,
    metaChanged,
  };
}

async function readMetaRecordsAtCommit(
  repoRoot: string,
  wikiSlug: string,
  articleSlug: string,
  sha: string,
  historicalDir: string,
  metaChanged: PageMetaChange[],
  runner: CommandRunner,
  artifactQuery?: string,
): Promise<MetaRecordSnapshot[]> {
  const recordsDir = historicalDir === '.' || historicalDir === '' ? '.meta/records' : `${historicalDir}/.meta/records`;
  const files = (await gitLsTree(repoRoot, sha, { dirPath: recordsDir, runner }))
    .filter((f) => f.endsWith('.md'))
    .sort();
  const changeByPath = new Map(metaChanged.map((c) => [c.path, c.status]));
  const metaRecordIds = new Set(files.map((f) => f.replace(/\.md$/, '')));
  const records: MetaRecordSnapshot[] = [];

  for (const fileName of files) {
    const repoRel = `${recordsDir}/${fileName}`;
    const raw = await gitShow(repoRoot, sha, repoRel, runner);
    if (raw === undefined) continue;
    records.push(
      await buildMetaRecordSnapshot(
        raw,
        fileName,
        repoRel,
        wikiSlug,
        articleSlug,
        metaRecordIds,
        changeByPath.get(repoRel),
        artifactQuery,
      ),
    );
  }

  return sortMetaRecords(records);
}

// TODO(DIFF-402): Remove once pre-DIFF-402 wikis migrate off ignoring `.meta/`.
async function readLegacyDiskMetaRecords(
  entry: Pick<WikiEntry, 'path' | 'slug' | 'subPath'>,
  articleSlug: string,
  artifactQuery?: string,
): Promise<MetaRecordSnapshot[]> {
  const articleDir = articleSlug ? path.join(entry.path, articleSlug) : entry.path;
  const recordsDir = path.join(articleDir, '.meta', 'records');
  let names: string[];
  try {
    names = (await fs.readdir(recordsDir)).filter((f) => f.endsWith('.md')).sort();
  } catch {
    return [];
  }
  const relDir = joinSubPath(entry.subPath, articleSlug);
  const repoPrefix = relDir === '.' || relDir === '' ? '.meta/records' : `${relDir}/.meta/records`;
  const metaRecordIds = new Set(names.map((f) => f.replace(/\.md$/, '')));
  const records: MetaRecordSnapshot[] = [];
  for (const fileName of names) {
    let raw: string;
    try {
      raw = await fs.readFile(path.join(recordsDir, fileName), 'utf8');
    } catch {
      continue;
    }
    records.push(
      await buildMetaRecordSnapshot(
        raw,
        fileName,
        `${repoPrefix}/${fileName}`,
        entry.slug,
        articleSlug,
        metaRecordIds,
        undefined,
        artifactQuery,
      ),
    );
  }
  return sortMetaRecords(records);
}

function sortMetaRecords(records: MetaRecordSnapshot[]): MetaRecordSnapshot[] {
  return [...records].sort((a, b) => {
    const statusDiff = (a.status === 'deprecated' ? 1 : 0) - (b.status === 'deprecated' ? 1 : 0);
    if (statusDiff !== 0) return statusDiff;
    const changedDiff = (a.changeInCommit ? 0 : 1) - (b.changeInCommit ? 0 : 1);
    if (changedDiff !== 0) return changedDiff;
    const timeKeyA = a.capturedAt ?? a.id;
    const timeKeyB = b.capturedAt ?? b.id;
    return timeKeyB.localeCompare(timeKeyA);
  });
}

async function buildMetaRecordSnapshot(
  raw: string,
  fileName: string,
  repoRel: string,
  wikiSlug: string,
  articleSlug: string,
  metaRecordIds: ReadonlySet<string>,
  changeInCommit?: 'A' | 'M' | 'D',
  artifactQuery?: string,
): Promise<MetaRecordSnapshot> {
  const parsed = parseMetaRecordRaw(raw, fileName.replace(/\.md$/, ''));
  const rendered = await renderArticle(parsed.body, {
    wiki: wikiSlug,
    slug: articleSlug,
    isIndex: true,
    metaRecordIds,
    ...(artifactQuery ? { metaArtifactQuery: artifactQuery } : {}),
  });
  const prefix = `meta-${parsed.id}-`;
  let html = rendered.html;
  const toc = rendered.toc.map((item) => {
    const scopedSlug = `${prefix}${item.slug}`;
    html = html.replace(`id="${item.slug}"`, `id="${scopedSlug}"`);
    return { ...item, slug: scopedSlug };
  });
  return {
    id: parsed.id,
    path: repoRel,
    kind: parsed.kind,
    ...(parsed.title ? { title: parsed.title } : {}),
    status: parsed.status,
    ...(parsed.capturedAt ? { capturedAt: parsed.capturedAt } : {}),
    body: parsed.body,
    html,
    ...(toc.length > 0 ? { toc } : {}),
    ...(changeInCommit ? { changeInCommit } : {}),
  };
}

function parseMetaRecordRaw(
  raw: string,
  id: string,
): { id: string; kind: string; title?: string; status: 'active' | 'deprecated'; capturedAt?: string; body: string } {
  const fence = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw);
  if (!fence) {
    return { id, kind: 'unknown', title: extractHeadingTitle(raw) ?? 'Metadata', status: 'active', body: raw };
  }
  const body = raw.slice(fence[0].length);
  const data = parseMetaYaml(fence[1]);
  if (!data) {
    return { id, kind: 'unknown', title: extractHeadingTitle(body) ?? 'Metadata', status: 'active', body };
  }
  const kind = nonEmptyString(data.kind) ?? 'unknown';
  const title = nonEmptyString(data.title) ?? extractHeadingTitle(body) ?? formatRecordKindTitle(kind);
  const status = data.status === 'deprecated' ? 'deprecated' : 'active';
  const capturedAt = typeof data.captured_at === 'string' ? data.captured_at : undefined;
  return { id, kind, title, status, capturedAt, body };
}

function parseMetaYaml(src: string): Record<string, unknown> | null {
  try {
    return parseDocument(src).toJS() as Record<string, unknown> | null;
  } catch {
    return null;
  }
}

function nonEmptyString(val: unknown): string | undefined {
  return typeof val === 'string' && val.trim() ? val.trim() : undefined;
}

function extractHeadingTitle(body: string): string | undefined {
  const m = /^[ \t]*#[ \t]+(.+?)[ \t]*#*$/m.exec(body);
  return m?.[1]?.trim() || undefined;
}

const RECORD_KIND_TITLES: Record<string, string> = {
  'pr-learning': 'PR learning',
  'session-learning': 'Session learning',
  'codebase-learning': 'Codebase learning',
  'external-source-learning': 'External source learning',
  'incident-learning': 'Incident learning',
  'dream-learning': 'Dream learning',
  'session-summary': 'Session summary',
  history: 'History',
};

function formatRecordKindTitle(kind: string): string {
  const mapped = RECORD_KIND_TITLES[kind.toLowerCase()];
  if (mapped) return mapped;
  const words = kind.replace(/[-_]+/g, ' ').trim();
  if (!words) return 'Metadata';
  return words[0].toUpperCase() + words.slice(1);
}

async function refFileTimestamps(
  repoRoot: string,
  ref: string,
  repoRelPath: string,
  runner: CommandRunner,
): Promise<{ created?: string; updated?: string }> {
  const [addRes, lastRes] = await Promise.all([
    runner('git', ['log', '--follow', '--diff-filter=A', '--format=%aI', ref, '--', repoRelPath], { cwd: repoRoot }),
    runner('git', ['log', '-1', '--format=%aI', ref, '--', repoRelPath], { cwd: repoRoot }),
  ]);
  const created =
    addRes.exitCode === 0
      ? addRes.stdout
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .pop()
      : undefined;
  const updated = lastRes.exitCode === 0 && lastRes.stdout.trim() ? lastRes.stdout.trim() : undefined;
  return { created, updated };
}

function extractPrNumber(subject: string): number | undefined {
  const squash = /\(#(\d+)\)/.exec(subject);
  if (squash?.[1]) return Number.parseInt(squash[1], 10);
  const merge = /Merge pull request #(\d+)/i.exec(subject);
  if (merge?.[1]) return Number.parseInt(merge[1], 10);
  return undefined;
}

const execFileAsync = promisify(execFile);

const ARTIFACT_MIMES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.pdf': 'application/pdf',
  '.md': 'text/markdown; charset=utf-8',
  '.mdx': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
};

function normaliseArtifactPath(relPath: string): string {
  if (!relPath || /[\\\0]/.test(relPath) || relPath.startsWith('/')) {
    throw new InvalidTargetError(relPath, 'expected a relative path inside .meta/artifacts/');
  }
  const segs = relPath.split('/').filter(Boolean);
  if (segs.length === 0 || segs.some((s) => s === '.' || s === '..' || s.startsWith('.'))) {
    throw new InvalidTargetError(relPath, 'path traversal or dot-prefixed segment in artifact path');
  }
  return segs.join('/');
}

function mimeForArtifact(relPath: string): string {
  const ext = path.posix.extname(relPath).toLowerCase();
  return ARTIFACT_MIMES[ext] ?? 'application/octet-stream';
}

async function gitShowBuffer(repoRoot: string, sha: string, repoRel: string): Promise<Uint8Array | undefined> {
  try {
    const { stdout } = await execFileAsync('git', ['show', `${sha}:${repoRel}`], {
      cwd: repoRoot,
      encoding: 'buffer',
      maxBuffer: 25 * 1024 * 1024,
    });
    return new Uint8Array(stdout.buffer, stdout.byteOffset, stdout.byteLength);
  } catch {
    return undefined;
  }
}

async function readDiskMetaArtifact(
  wikiPath: string,
  articleSlug: string,
  cleanArtifact: string,
): Promise<Uint8Array | undefined> {
  const articleDir = articleSlug ? path.join(wikiPath, articleSlug) : wikiPath;
  const artifactsRoot = path.resolve(articleDir, '.meta', 'artifacts');
  const fullPath = path.resolve(artifactsRoot, cleanArtifact);
  if (fullPath !== artifactsRoot && !fullPath.startsWith(`${artifactsRoot}${path.sep}`)) {
    throw new InvalidTargetError(cleanArtifact, 'artifact path escapes .meta/artifacts');
  }
  try {
    const [realRoot, realFile] = await Promise.all([fs.realpath(artifactsRoot), fs.realpath(fullPath)]);
    if (realFile !== realRoot && !realFile.startsWith(`${realRoot}${path.sep}`)) {
      throw new InvalidTargetError(cleanArtifact, 'artifact symlink escapes .meta/artifacts');
    }
    const stat = await fs.stat(realFile);
    if (!stat.isFile()) return undefined;
    const buf = await fs.readFile(realFile);
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  } catch (err) {
    if (err instanceof InvalidTargetError) throw err;
    return undefined;
  }
}
