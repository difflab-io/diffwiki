import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ChecksumVerificationError, TargetConflictError, pathExists } from '@diffwiki/tsutils/server/fsx';
import { defaultCommandRunner, type CommandRunner } from '../../forge';
import { createLibLogger } from '@diffwiki/tsutils/logx';
import { ensureWikiMeta, reindexMeta } from '../../meta';
import type { CopiedFile, Migration, MigrationContext } from '../migrate';
import type { WikiEntry, WikiRegistry } from '../../types';

// types -----------------------------------------------------------------------

export interface WikiColocationOutcome {
  slug: string;
  path: string;
  status: 'migrated' | 'already-migrated' | 'skipped-readonly' | 'skipped-missing';
  convertedArticles: number;
  rewrittenLinks: number;
  copiedMetaFiles: number;
  verifiedChecksums: number;
  warnings: string[];
}

export interface ArticleDirsMigrationResult {
  dryRun: boolean;
  wikis: WikiColocationOutcome[];
  legacyMetaDirsRetained: string[];
  warnings: string[];
}

interface FlatMovePlan {
  srcAbs: string;
  srcRel: string;
  dstAbs: string;
  dstRel: string;
  dstDirAbs: string;
  targetDirExisted: boolean;
}

interface IndexRewritePlan {
  absPath: string;
  relPath: string;
  originalBuffer: Buffer;
  updatedContent: string;
  rewrittenLinks: number;
}

interface LegacyMetaRecordPlan {
  srcAbs: string;
  dstAbs: string;
  dstDirAbs: string;
  transformedContent?: string;
}

interface LegacyAttachmentPlan {
  srcAbs: string;
  dstAbs: string;
}

interface RollbackJournal {
  createdFiles: string[];
  createdDirs: string[];
  originalBackups: Map<string, Buffer>;
  deletedOriginals: Map<string, Buffer>;
}

// api -------------------------------------------------------------------------

const log = createLibLogger('diffwiki', 'migrate');

export const ARTICLE_DIRS_MIGRATION_ID = 'article-dirs-and-colocated-meta';
export const ARTICLE_DIRS_FROM_VERSION = '0.24.0';
export const ARTICLE_DIRS_TO_VERSION = '0.27.0';

/**
 * SemVer migration script registered in `MIGRATIONS` (`0.24.0 -> 0.27.0`).
 * Converts flat `<slug>.md`/`.mdx` leaves in managed and local writable wikis to
 * `<slug>/index.md`/`.mdx`, rewrites relative links for relocated files, copies
 * legacy `<home>/wikis/<slug>/meta/` records and attachments into colocated
 * `.meta/` directories with SHA-256 verification, keeps `.meta/` git-ignored and
 * dirty/untracked work uncommitted, rolls back on error, and retains legacy meta
 * directories untouched.
 */
export const articleDirsAndColocatedMetaMigration: Migration = {
  id: ARTICLE_DIRS_MIGRATION_ID,
  fromVersion: ARTICLE_DIRS_FROM_VERSION,
  toVersion: ARTICLE_DIRS_TO_VERSION,
  description: 'Convert flat articles to directory layout (<slug>/index.md) with colocated .meta/ storage',
  async apply(ctx: MigrationContext): Promise<void> {
    const runner = (ctx.options?.runner as CommandRunner | undefined) ?? defaultCommandRunner;
    const result = await applyArticleDirsMigration(ctx, runner);
    if (typeof ctx.options?.onResult === 'function') {
      (ctx.options.onResult as (r: ArticleDirsMigrationResult) => void)(result);
    }
  },
};

// helpers ---------------------------------------------------------------------

const INDEX_RE = /^(index|readme)\.mdx?$/i;
const MARKDOWN_RE = /\.mdx?$/i;
const INDEX_CANDIDATES = ['index.md', 'index.mdx', 'README.md', 'README.mdx'] as const;

async function applyArticleDirsMigration(
  ctx: MigrationContext,
  runner: CommandRunner,
): Promise<ArticleDirsMigrationResult> {
  const home = path.resolve(ctx.home);
  const dryRun = ctx.dryRun;
  const registryPath = path.join(home, 'wikis.json');

  log.debug('starting article-dirs-and-colocated-meta migration', { home, dryRun });
  if (!(await pathExists(registryPath))) {
    log.debug('wikis.json not found; nothing to migrate', { home });
    return { dryRun, wikis: [], legacyMetaDirsRetained: [], warnings: [] };
  }

  const registry = JSON.parse(await fs.readFile(registryPath, 'utf8')) as WikiRegistry;
  const outcomes: WikiColocationOutcome[] = [];
  const legacyMetaDirsRetained: string[] = [];
  const topWarnings: string[] = [];

  for (const entry of registry.wikis) {
    const outcome = await migrateSingleWiki(ctx, home, entry, runner, legacyMetaDirsRetained);
    outcomes.push(outcome);
    topWarnings.push(...outcome.warnings);
  }

  log.debug('completed article-dirs-and-colocated-meta migration', {
    home,
    dryRun,
    wikis: outcomes.length,
    migrated: outcomes.filter((o) => o.status === 'migrated').length,
    skippedReadonly: outcomes.filter((o) => o.status === 'skipped-readonly').length,
    skippedMissing: outcomes.filter((o) => o.status === 'skipped-missing').length,
    legacyMetaDirsRetained: legacyMetaDirsRetained.length,
  });

  return { dryRun, wikis: outcomes, legacyMetaDirsRetained, warnings: topWarnings };
}

async function migrateSingleWiki(
  ctx: MigrationContext,
  home: string,
  entry: WikiEntry,
  runner: CommandRunner,
  legacyMetaDirsRetained: string[],
): Promise<WikiColocationOutcome> {
  const wikiRoot = path.resolve(entry.path);
  const warnings: string[] = [];

  if (!entry.writable) {
    const msg = `skipped read-only wiki "${entry.slug}" at ${wikiRoot}`;
    warnings.push(msg);
    log.debug(msg, { wiki: entry.slug, path: wikiRoot });
    return {
      slug: entry.slug,
      path: wikiRoot,
      status: 'skipped-readonly',
      convertedArticles: 0,
      rewrittenLinks: 0,
      copiedMetaFiles: 0,
      verifiedChecksums: 0,
      warnings,
    };
  }

  if (!(await isDirectory(wikiRoot))) {
    const msg = `wiki directory not found for "${entry.slug}" at ${wikiRoot}; skipped`;
    warnings.push(msg);
    log.debug(msg, { wiki: entry.slug, path: wikiRoot });
    return {
      slug: entry.slug,
      path: wikiRoot,
      status: 'skipped-missing',
      convertedArticles: 0,
      rewrittenLinks: 0,
      copiedMetaFiles: 0,
      verifiedChecksums: 0,
      warnings,
    };
  }

  const flatMoves = await planFlatArticleMoves(wikiRoot);
  const movedMap = new Map<string, string>(flatMoves.map((m) => [m.srcRel, m.dstRel]));
  const existingIndexes = await collectExistingIndexFiles(wikiRoot);
  const indexRewrites = await planExistingIndexRewrites(wikiRoot, existingIndexes, movedMap);

  const legacyMetaDir = path.join(home, 'wikis', entry.slug, 'meta');
  const hasLegacyMeta = await isDirectory(legacyMetaDir);
  if (hasLegacyMeta) {
    legacyMetaDirsRetained.push(legacyMetaDir);
  }
  const { recordPlans, attachmentPlans } = hasLegacyMeta
    ? await planLegacyMetaCopies(legacyMetaDir, wikiRoot, entry.slug, movedMap, warnings)
    : { recordPlans: [], attachmentPlans: [] };

  const movedLinkCount = await countMovedLeafLinkRewrites(flatMoves, movedMap);
  const totalRewrittenLinks = movedLinkCount + indexRewrites.reduce((acc, r) => acc + r.rewrittenLinks, 0);
  const totalMetaFiles = recordPlans.length + attachmentPlans.length;
  const hasWikiMetaManifest = await pathExists(path.join(wikiRoot, '.meta', 'META.md'));

  if (flatMoves.length === 0 && indexRewrites.length === 0 && totalMetaFiles === 0 && hasWikiMetaManifest) {
    if (!ctx.dryRun && entry.managed && (await hasGitRepo(entry.repoRoot))) {
      await ensureMetaGitignored(entry.repoRoot);
    }
    return {
      slug: entry.slug,
      path: wikiRoot,
      status: 'already-migrated',
      convertedArticles: 0,
      rewrittenLinks: 0,
      copiedMetaFiles: 0,
      verifiedChecksums: 0,
      warnings,
    };
  }

  if (ctx.dryRun) {
    log.debug('planned wiki colocation migration (dry-run)', {
      wiki: entry.slug,
      convertedArticles: flatMoves.length,
      rewrittenLinks: totalRewrittenLinks,
      copiedMetaFiles: totalMetaFiles,
    });
    return {
      slug: entry.slug,
      path: wikiRoot,
      status: 'migrated',
      convertedArticles: flatMoves.length,
      rewrittenLinks: totalRewrittenLinks,
      copiedMetaFiles: totalMetaFiles,
      verifiedChecksums: 0,
      warnings,
    };
  }

  return executeWikiMigration({
    ctx,
    entry,
    wikiRoot,
    runner,
    flatMoves,
    movedMap,
    indexRewrites,
    recordPlans,
    attachmentPlans,
    warnings,
  });
}

async function executeWikiMigration(args: {
  ctx: MigrationContext;
  entry: WikiEntry;
  wikiRoot: string;
  runner: CommandRunner;
  flatMoves: FlatMovePlan[];
  movedMap: ReadonlyMap<string, string>;
  indexRewrites: IndexRewritePlan[];
  recordPlans: LegacyMetaRecordPlan[];
  attachmentPlans: LegacyAttachmentPlan[];
  warnings: string[];
}): Promise<WikiColocationOutcome> {
  const { ctx, entry, wikiRoot, runner, flatMoves, movedMap, indexRewrites, recordPlans, attachmentPlans, warnings } =
    args;

  const isManagedGit = entry.managed && (await hasGitRepo(entry.repoRoot));
  const trackedBefore = isManagedGit ? await captureTrackedGitPaths(entry.repoRoot, runner) : new Set<string>();
  const dirtyBefore = isManagedGit ? await captureDirtyGitPaths(entry.repoRoot, runner) : new Set<string>();
  const gitignorePath = path.join(entry.repoRoot, '.gitignore');
  const gitignoreWasDirty = isManagedGit ? dirtyBefore.has('.gitignore') : false;

  const journal: RollbackJournal = {
    createdFiles: [],
    createdDirs: [],
    originalBackups: new Map(),
    deletedOriginals: new Map(),
  };

  try {
    const verifiedCopies: CopiedFile[] = [];
    let verifiedRewrites = 0;
    let totalRewrittenLinks = 0;

    // 1. Copy/write all relocated flat leaves BEFORE deleting any source file.
    for (const move of flatMoves) {
      if (!move.targetDirExisted) {
        await fs.mkdir(move.dstDirAbs, { recursive: true });
        journal.createdDirs.push(move.dstDirAbs);
      }
      const raw = await fs.readFile(move.srcAbs, 'utf8');
      const { content, rewrittenCount } = rewriteRelativeMarkdownLinks(raw, {
        fromRelPath: move.srcRel,
        toRelPath: move.dstRel,
        movedMap,
      });
      totalRewrittenLinks += rewrittenCount;
      if (rewrittenCount === 0) {
        const copied = await ctx.copyFileVerified(move.srcAbs, move.dstAbs);
        journal.createdFiles.push(move.dstAbs);
        verifiedCopies.push(copied);
      } else {
        await writeAndVerifyText(ctx, move.dstAbs, content);
        journal.createdFiles.push(move.dstAbs);
        verifiedRewrites += 1;
      }
    }

    // 2. Rewrite existing index.md files that referenced moved flat leaves.
    for (const rewrite of indexRewrites) {
      journal.originalBackups.set(rewrite.absPath, rewrite.originalBuffer);
      await writeAndVerifyText(ctx, rewrite.absPath, rewrite.updatedContent);
      totalRewrittenLinks += rewrite.rewrittenLinks;
      verifiedRewrites += 1;
    }

    // 3. Copy legacy metadata records & attachments into colocated .meta/.
    for (const rec of recordPlans) {
      await ensureDirTracked(rec.dstDirAbs, journal);
      if (rec.transformedContent !== undefined) {
        await writeAndVerifyText(ctx, rec.dstAbs, rec.transformedContent);
        journal.createdFiles.push(rec.dstAbs);
        verifiedRewrites += 1;
      } else {
        const copied = await ctx.copyFileVerified(rec.srcAbs, rec.dstAbs);
        journal.createdFiles.push(rec.dstAbs);
        verifiedCopies.push(copied);
      }
    }
    for (const att of attachmentPlans) {
      await ensureDirTracked(path.dirname(att.dstAbs), journal);
      const copied = await ctx.copyFileVerified(att.srcAbs, att.dstAbs);
      journal.createdFiles.push(att.dstAbs);
      verifiedCopies.push(copied);
    }

    // 4. Verify all direct copies with SHA-256 digests BEFORE deleting legacy flat leaves.
    const verified = await ctx.verifyCopies(verifiedCopies);
    const totalVerifiedChecksums = verified.verifiedChecksums + verifiedRewrites;

    // 5. Remove original flat files (keeping in-memory backup for rollback if later step fails).
    for (const move of flatMoves) {
      const origBuf = await fs.readFile(move.srcAbs);
      journal.deletedOriginals.set(move.srcAbs, origBuf);
      await fs.rm(move.srcAbs, { force: true });
    }

    // 6. Seed wiki & article colocated .meta/ manifests and reindex.
    await ensureWikiMeta(entry);
    await reindexMeta([entry]);

    // 7. Ensure `.meta/` is git-ignored and commit clean moves in managed repos only.
    if (isManagedGit) {
      const gitignoreBackup = (await pathExists(gitignorePath)) ? await fs.readFile(gitignorePath) : null;
      const gitignoreChanged = await ensureMetaGitignored(entry.repoRoot);
      if (gitignoreChanged && gitignoreBackup !== null) {
        journal.originalBackups.set(gitignorePath, gitignoreBackup);
      } else if (gitignoreChanged) {
        journal.createdFiles.push(gitignorePath);
      }
      await commitCleanManagedMoves({
        repoRoot: entry.repoRoot,
        wikiRoot,
        flatMoves,
        indexRewrites,
        trackedBefore,
        dirtyBefore,
        gitignoreChanged: gitignoreChanged && !gitignoreWasDirty,
        runner,
      });
    }

    log.debug('migrated wiki to directory layout with colocated metadata', {
      wiki: entry.slug,
      convertedArticles: flatMoves.length,
      rewrittenLinks: totalRewrittenLinks,
      copiedMetaFiles: recordPlans.length + attachmentPlans.length,
      verifiedChecksums: totalVerifiedChecksums,
      managedGitCommit: isManagedGit,
    });

    return {
      slug: entry.slug,
      path: wikiRoot,
      status: 'migrated',
      convertedArticles: flatMoves.length,
      rewrittenLinks: totalRewrittenLinks,
      copiedMetaFiles: recordPlans.length + attachmentPlans.length,
      verifiedChecksums: totalVerifiedChecksums,
      warnings,
    };
  } catch (err) {
    log.debug('rolling back wiki colocation migration after error', {
      wiki: entry.slug,
      error: err instanceof Error ? err.message : String(err),
    });
    await rollbackJournal(journal);
    throw err;
  }
}

async function rollbackJournal(journal: RollbackJournal): Promise<void> {
  for (const [origPath, buf] of journal.deletedOriginals.entries()) {
    await fs.mkdir(path.dirname(origPath), { recursive: true }).catch(() => undefined);
    await fs.writeFile(origPath, buf).catch(() => undefined);
  }
  for (const [origPath, buf] of journal.originalBackups.entries()) {
    await fs.writeFile(origPath, buf).catch(() => undefined);
  }
  for (const created of [...journal.createdFiles].reverse()) {
    await fs.rm(created, { force: true }).catch(() => undefined);
  }
  for (const dir of [...journal.createdDirs].reverse()) {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function ensureDirTracked(dirAbs: string, journal: RollbackJournal): Promise<void> {
  if (await pathExists(dirAbs)) return;
  const missingAncestors: string[] = [];
  let cur = dirAbs;
  while (!(await pathExists(cur))) {
    missingAncestors.push(cur);
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  await fs.mkdir(dirAbs, { recursive: true });
  for (const ancestor of missingAncestors.reverse()) {
    journal.createdDirs.push(ancestor);
  }
}

async function writeAndVerifyText(ctx: MigrationContext, absPath: string, content: string): Promise<void> {
  const expectedBuf = Buffer.from(content, 'utf8');
  const expectedSha = createHash('sha256').update(expectedBuf).digest('hex');
  await ctx.atomicWriteFile(absPath, content);
  const actualBuf = await fs.readFile(absPath);
  const actualSha = createHash('sha256').update(actualBuf).digest('hex');
  if (actualBuf.length !== expectedBuf.length || actualSha !== expectedSha) {
    throw new ChecksumVerificationError(
      `rewritten file verification failed for ${absPath}: expected ${expectedSha}, got ${actualSha}`,
    );
  }
}

async function planFlatArticleMoves(wikiRoot: string): Promise<FlatMovePlan[]> {
  const plans: FlatMovePlan[] = [];
  const walk = async (dirAbs: string, relDir: string): Promise<void> => {
    const entries = await readDirSorted(dirAbs);
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const full = path.join(dirAbs, entry.name);
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(full, rel);
      } else if (entry.isFile() && MARKDOWN_RE.test(entry.name) && !INDEX_RE.test(entry.name)) {
        const ext = path.extname(entry.name);
        const stem = entry.name.slice(0, -ext.length);
        const dstDirAbs = path.join(dirAbs, stem);
        const dstAbs = path.join(dstDirAbs, `index${ext}`);
        const dstRel = relDir ? `${relDir}/${stem}/index${ext}` : `${stem}/index${ext}`;
        const targetDirExisted = await assertFlatTargetFree(full, dstDirAbs);
        plans.push({
          srcAbs: full,
          srcRel: rel,
          dstAbs,
          dstRel,
          dstDirAbs,
          targetDirExisted,
        });
      }
    }
  };
  await walk(wikiRoot, '');
  return plans;
}

async function assertFlatTargetFree(srcAbs: string, dstDirAbs: string): Promise<boolean> {
  let st;
  try {
    st = await fs.lstat(dstDirAbs);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw err;
  }
  if (!st.isDirectory()) {
    throw new TargetConflictError(`cannot convert ${srcAbs}: non-directory target already exists at ${dstDirAbs}`);
  }
  for (const candidate of INDEX_CANDIDATES) {
    const conflictPath = path.join(dstDirAbs, candidate);
    if (await pathExists(conflictPath)) {
      throw new TargetConflictError(`cannot convert ${srcAbs}: directory index already exists at ${conflictPath}`);
    }
  }
  return true;
}

async function collectExistingIndexFiles(wikiRoot: string): Promise<Array<{ absPath: string; relPath: string }>> {
  const out: Array<{ absPath: string; relPath: string }> = [];
  const walk = async (dirAbs: string, relDir: string): Promise<void> => {
    const entries = await readDirSorted(dirAbs);
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const full = path.join(dirAbs, entry.name);
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(full, rel);
      } else if (entry.isFile() && INDEX_RE.test(entry.name)) {
        out.push({ absPath: full, relPath: rel });
      }
    }
  };
  await walk(wikiRoot, '');
  return out;
}

async function planExistingIndexRewrites(
  _wikiRoot: string,
  indexes: Array<{ absPath: string; relPath: string }>,
  movedMap: ReadonlyMap<string, string>,
): Promise<IndexRewritePlan[]> {
  if (movedMap.size === 0) return [];
  const rewrites: IndexRewritePlan[] = [];
  for (const idx of indexes) {
    const originalBuffer = await fs.readFile(idx.absPath);
    const raw = originalBuffer.toString('utf8');
    const { content, rewrittenCount } = rewriteRelativeMarkdownLinks(raw, {
      fromRelPath: idx.relPath,
      toRelPath: idx.relPath,
      movedMap,
    });
    if (rewrittenCount > 0) {
      rewrites.push({
        absPath: idx.absPath,
        relPath: idx.relPath,
        originalBuffer,
        updatedContent: content,
        rewrittenLinks: rewrittenCount,
      });
    }
  }
  return rewrites;
}

async function countMovedLeafLinkRewrites(
  flatMoves: FlatMovePlan[],
  movedMap: ReadonlyMap<string, string>,
): Promise<number> {
  let count = 0;
  for (const move of flatMoves) {
    const raw = await fs.readFile(move.srcAbs, 'utf8');
    const { rewrittenCount } = rewriteRelativeMarkdownLinks(raw, {
      fromRelPath: move.srcRel,
      toRelPath: move.dstRel,
      movedMap,
    });
    count += rewrittenCount;
  }
  return count;
}

async function planLegacyMetaCopies(
  legacyMetaDir: string,
  wikiRoot: string,
  wikiSlug: string,
  movedMap: ReadonlyMap<string, string>,
  warnings: string[],
): Promise<{ recordPlans: LegacyMetaRecordPlan[]; attachmentPlans: LegacyAttachmentPlan[] }> {
  const recordPlans: LegacyMetaRecordPlan[] = [];
  const attachmentPlans: LegacyAttachmentPlan[] = [];
  const dotMetaDirs = await discoverLegacyDotMetaDirs(legacyMetaDir);
  const plannedContentByDest = new Map<string, string>();
  const plannedAttachmentDests = new Set<string>();

  for (const { dotMetaAbs, scopePrefix } of dotMetaDirs) {
    const recordTargetDirById = new Map<string, string>();
    const recordsDir = path.join(dotMetaAbs, 'records');
    if (await isDirectory(recordsDir)) {
      const recordEntries = await readDirSorted(recordsDir);
      for (const entry of recordEntries) {
        if (!entry.isFile() || !entry.name.endsWith('.md') || entry.isSymbolicLink()) continue;
        const srcAbs = path.join(recordsDir, entry.name);
        const raw = await fs.readFile(srcAbs, 'utf8');
        const parsedHeader = extractLegacyMetaHeader(raw);
        const { targetMetaDir, newArticlePath } = await resolveLegacyRecordTarget({
          wikiRoot,
          scopePrefix,
          legacyArticlePath: parsedHeader.articlePath,
          movedMap,
          warnings,
          recordFile: srcAbs,
        });
        const recordId = entry.name.slice(0, -3);
        recordTargetDirById.set(recordId, targetMetaDir);

        const transformed = rewriteLegacyMetaFrontmatter(raw, {
          wikiSlug,
          newArticlePath,
          oldArticlePath: parsedHeader.articlePath,
          articleKey: parsedHeader.articleKey,
          hasWikiField: parsedHeader.hasWikiField,
        });

        const dstRecordsDir = path.join(targetMetaDir, 'records');
        const dstAbs = await allocateMetaDestPath(dstRecordsDir, entry.name, transformed ?? raw, plannedContentByDest);
        if (!dstAbs) continue;
        recordPlans.push({
          srcAbs,
          dstAbs,
          dstDirAbs: dstRecordsDir,
          ...(transformed !== undefined ? { transformedContent: transformed } : {}),
        });
      }

      // Copy companion subdirectories stored alongside records (e.g. `<record-id>.sources/**` or `<record-id>/**`).
      for (const entry of recordEntries) {
        if (!entry.isDirectory() || entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
        const recordId = entry.name.replace(/\.sources$/, '');
        const targetMetaDir = recordTargetDirById.get(recordId) ?? path.join(wikiRoot, '.meta');
        const srcSubDir = path.join(recordsDir, entry.name);
        for (const relFile of await collectAllFilesRecursive(srcSubDir)) {
          const srcAbs = path.join(srcSubDir, relFile);
          const dstAbs = path.join(targetMetaDir, 'records', entry.name, relFile);
          if (plannedAttachmentDests.has(dstAbs) || (await pathExists(dstAbs))) continue;
          plannedAttachmentDests.add(dstAbs);
          attachmentPlans.push({ srcAbs, dstAbs });
        }
      }
    }

    const attachmentsDir = path.join(dotMetaAbs, 'attachments');
    if (await isDirectory(attachmentsDir)) {
      for (const recEntry of await readDirSorted(attachmentsDir)) {
        if (!recEntry.isDirectory() || recEntry.name.startsWith('.') || recEntry.isSymbolicLink()) continue;
        const targetMetaDir = recordTargetDirById.get(recEntry.name) ?? path.join(wikiRoot, '.meta');
        const srcRecAttDir = path.join(attachmentsDir, recEntry.name);
        for (const relFile of await collectAllFilesRecursive(srcRecAttDir)) {
          const srcAbs = path.join(srcRecAttDir, relFile);
          const dstAbs = path.join(targetMetaDir, 'attachments', recEntry.name, relFile);
          if (plannedAttachmentDests.has(dstAbs) || (await pathExists(dstAbs))) continue;
          plannedAttachmentDests.add(dstAbs);
          attachmentPlans.push({ srcAbs, dstAbs });
        }
      }
    }
  }

  return { recordPlans, attachmentPlans };
}

async function discoverLegacyDotMetaDirs(
  legacyMetaDir: string,
): Promise<Array<{ dotMetaAbs: string; scopePrefix: string }>> {
  const out: Array<{ dotMetaAbs: string; scopePrefix: string }> = [];
  const walk = async (dirAbs: string, relPrefix: string): Promise<void> => {
    for (const entry of await readDirSorted(dirAbs)) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const full = path.join(dirAbs, entry.name);
      if (entry.name === '.meta') {
        out.push({ dotMetaAbs: full, scopePrefix: relPrefix });
      } else if (!entry.name.startsWith('.')) {
        await walk(full, relPrefix ? `${relPrefix}/${entry.name}` : entry.name);
      }
    }
  };
  await walk(legacyMetaDir, '');
  return out;
}

function extractLegacyMetaHeader(raw: string): {
  articlePath?: string;
  articleKey?: 'article_path' | 'article';
  hasWikiField: boolean;
} {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return { hasWikiField: false };
  const fm = match[1];
  const articlePathMatch = fm.match(/^article_path:\s*(.+)$/m);
  const legacyArticleMatch = articlePathMatch ? null : fm.match(/^article:\s*(.+)$/m);
  const matched = articlePathMatch ?? legacyArticleMatch;
  const articleKey = articlePathMatch ? 'article_path' : legacyArticleMatch ? 'article' : undefined;
  const hasWikiField = /^wiki:\s*.+$/m.test(fm);
  const articlePath = matched ? matched[1].trim().replace(/^['"]|['"]$/g, '') : undefined;
  return { articlePath: articlePath || undefined, articleKey, hasWikiField };
}

async function resolveLegacyRecordTarget(args: {
  wikiRoot: string;
  scopePrefix: string;
  legacyArticlePath?: string;
  movedMap: ReadonlyMap<string, string>;
  warnings: string[];
  recordFile: string;
}): Promise<{ targetMetaDir: string; newArticlePath?: string }> {
  const { wikiRoot, scopePrefix, legacyArticlePath, movedMap, warnings, recordFile } = args;
  if (!legacyArticlePath) {
    return { targetMetaDir: path.join(wikiRoot, '.meta') };
  }

  const norm = legacyArticlePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const candidates = scopePrefix && !norm.startsWith(`${scopePrefix}/`) ? [norm, `${scopePrefix}/${norm}`] : [norm];

  for (const candidate of candidates) {
    const moved = movedMap.get(candidate);
    if (moved) {
      const dir = path.posix.dirname(moved);
      const targetMetaDir = dir === '.' ? path.join(wikiRoot, '.meta') : path.join(wikiRoot, dir, '.meta');
      return { targetMetaDir, newArticlePath: moved };
    }
    if (await pathExists(path.join(wikiRoot, candidate))) {
      const dir = path.posix.dirname(candidate);
      const targetMetaDir = dir === '.' ? path.join(wikiRoot, '.meta') : path.join(wikiRoot, dir, '.meta');
      return { targetMetaDir, newArticlePath: candidate };
    }
    // Check if already converted earlier (e.g. `guide/setup.md` -> `guide/setup/index.md`)
    if (MARKDOWN_RE.test(candidate) && !INDEX_RE.test(path.posix.basename(candidate))) {
      const ext = path.posix.extname(candidate);
      const converted = `${candidate.slice(0, -ext.length)}/index${ext}`;
      if (await pathExists(path.join(wikiRoot, converted))) {
        const dir = path.posix.dirname(converted);
        return { targetMetaDir: path.join(wikiRoot, dir, '.meta'), newArticlePath: converted };
      }
    }
  }

  warnings.push(
    `legacy meta record ${recordFile} references missing article "${legacyArticlePath}"; placed under wiki-root .meta/`,
  );
  return { targetMetaDir: path.join(wikiRoot, '.meta') };
}

function rewriteLegacyMetaFrontmatter(
  raw: string,
  opts: {
    wikiSlug: string;
    newArticlePath?: string;
    oldArticlePath?: string;
    articleKey?: 'article_path' | 'article';
    hasWikiField: boolean;
  },
): string | undefined {
  const match = raw.match(/^(---\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))([\s\S]*)$/);
  if (!match) return undefined;
  const [, open, fm, close, body] = match;
  let updatedFm = fm;
  let changed = false;

  const keyRe = /^(?:article_path|article):\s*.+$/m;
  if (opts.newArticlePath && (opts.newArticlePath !== opts.oldArticlePath || opts.articleKey === 'article')) {
    if (keyRe.test(updatedFm)) {
      updatedFm = updatedFm.replace(keyRe, `article_path: ${opts.newArticlePath}`);
      changed = true;
    }
  } else if (!opts.newArticlePath && opts.oldArticlePath) {
    updatedFm = updatedFm.replace(/^(?:article_path|article):\s*.+\r?\n?/m, '');
    changed = true;
  }

  if (!opts.hasWikiField) {
    if (/^collection:\s*.+$/m.test(updatedFm)) {
      updatedFm = updatedFm.replace(/^collection:\s*.+$/m, `wiki: ${opts.wikiSlug}`);
    } else {
      updatedFm = `${updatedFm}\nwiki: ${opts.wikiSlug}`;
    }
    changed = true;
  }

  if (!changed) return undefined;
  return `${open}${updatedFm.replace(/\r?\n$/, '')}${close}${body}`;
}

async function allocateMetaDestPath(
  dstDir: string,
  fileName: string,
  expectedContent: string,
  plannedContentByDest: Map<string, string>,
): Promise<string | null> {
  const ext = path.extname(fileName);
  const stem = fileName.slice(0, -ext.length);
  for (let suffix = 1; suffix <= 999; suffix++) {
    const candidateName = suffix === 1 ? fileName : `${stem}-${suffix}${ext}`;
    const candidate = path.join(dstDir, candidateName);
    if (plannedContentByDest.has(candidate)) {
      if (plannedContentByDest.get(candidate) === expectedContent) return null; // exact duplicate across legacy mirrors
      continue;
    }
    if (await pathExists(candidate)) {
      const existing = await fs.readFile(candidate, 'utf8').catch(() => null);
      if (existing === expectedContent) return null; // already copied identically
      continue;
    }
    plannedContentByDest.set(candidate, expectedContent);
    return candidate;
  }
  throw new TargetConflictError(`could not allocate metadata filename for ${fileName} in ${dstDir}`);
}

function rewriteRelativeMarkdownLinks(
  markdown: string,
  opts: { fromRelPath: string; toRelPath: string; movedMap: ReadonlyMap<string, string> },
): { content: string; rewrittenCount: number } {
  const fromDir = normalizePosixDir(path.posix.dirname(opts.fromRelPath));
  const toDir = normalizePosixDir(path.posix.dirname(opts.toRelPath));
  const lines = markdown.split('\n');
  let rewrittenCount = 0;

  let i = 0;
  // Skip YAML frontmatter if present at top of file.
  if (lines.length > 0 && /^---\r?$/.test(lines[0])) {
    i = 1;
    while (i < lines.length && !/^(---|\.\.\.)\r?$/.test(lines[i])) i++;
    if (i < lines.length) i++;
  }

  let activeFence: { char: string; len: number } | null = null;
  for (; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = line.match(/^[ \t]{0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const token = fenceMatch[1];
      if (!activeFence) {
        activeFence = { char: token[0], len: token.length };
      } else if (token[0] === activeFence.char && token.length >= activeFence.len) {
        activeFence = null;
      }
      continue;
    }
    if (activeFence) continue;

    // Reference-style link definition: [id]: ./target.md "optional title"
    const refMatch = line.match(/^([ \t]{0,3}\[[^\]]+\]:[ \t]*)(<[^>]+>|\S+)(.*)$/);
    if (refMatch) {
      const [, prefix, rawTarget, rest] = refMatch;
      const rewritten = rewriteSingleHref(rawTarget, fromDir, toDir, opts.movedMap);
      if (rewritten !== rawTarget) {
        lines[i] = `${prefix}${rewritten}${rest}`;
        rewrittenCount += 1;
      }
      continue;
    }

    // Inline links/images outside inline code spans.
    const { line: nextLine, count } = rewriteInlineLinksOutsideCode(line, fromDir, toDir, opts.movedMap);
    if (count > 0) {
      lines[i] = nextLine;
      rewrittenCount += count;
    }
  }

  return { content: lines.join('\n'), rewrittenCount };
}

function rewriteInlineLinksOutsideCode(
  line: string,
  fromDir: string,
  toDir: string,
  movedMap: ReadonlyMap<string, string>,
): { line: string; count: number } {
  let count = 0;
  // Split around inline code spans (`...`) so code examples stay untouched.
  const segments = line.split(/(`+[^`]*`+)/g);
  const rewritten = segments.map((seg, idx) => {
    if (idx % 2 === 1) return seg;
    return seg.replace(
      /(!?\[(?:[^\]\\]|\\.)*\]\()(<[^>]+>|[^)\s]+)([^)]*\))/g,
      (_full, open: string, rawTarget: string, close: string) => {
        const next = rewriteSingleHref(rawTarget, fromDir, toDir, movedMap);
        if (next !== rawTarget) count += 1;
        return `${open}${next}${close}`;
      },
    );
  });
  return { line: rewritten.join(''), count };
}

function rewriteSingleHref(
  rawToken: string,
  fromDir: string,
  toDir: string,
  movedMap: ReadonlyMap<string, string>,
): string {
  const angleWrapped = rawToken.startsWith('<') && rawToken.endsWith('>');
  const raw = angleWrapped ? rawToken.slice(1, -1) : rawToken;
  if (isNonRelativeHref(raw)) return rawToken;

  const suffixMatch = /[#?].*$/.exec(raw);
  const suffix = suffixMatch ? suffixMatch[0] : '';
  const pathPart = suffix ? raw.slice(0, raw.length - suffix.length) : raw;
  if (!pathPart) return rawToken;

  const hadDotSlash = pathPart.startsWith('./');
  const hadMdExt = MARKDOWN_RE.test(pathPart);
  const resolvedOld = path.posix.normalize(fromDir ? path.posix.join(fromDir, pathPart) : pathPart);

  let targetPosix = resolvedOld;
  if (hadMdExt && movedMap.has(resolvedOld)) {
    targetPosix = movedMap.get(resolvedOld)!;
  }

  let nextPath = path.posix.relative(toDir, targetPosix);
  if (!nextPath) nextPath = '.';
  if (hadDotSlash && !nextPath.startsWith('.') && !nextPath.startsWith('..')) {
    nextPath = `./${nextPath}`;
  }

  if (nextPath === pathPart) return rawToken;
  const result = `${nextPath}${suffix}`;
  return angleWrapped ? `<${result}>` : result;
}

function isNonRelativeHref(href: string): boolean {
  if (!href) return true;
  if (href.startsWith('/') || href.startsWith('#') || href.startsWith('?') || href.startsWith('//')) return true;
  return /^[a-z][a-z0-9+.-]*:/i.test(href);
}

function normalizePosixDir(dir: string): string {
  return dir === '.' ? '' : dir;
}

async function captureTrackedGitPaths(repoRoot: string, runner: CommandRunner): Promise<Set<string>> {
  const res = await runner('git', ['ls-files', '-z'], { cwd: repoRoot });
  const tracked = new Set<string>();
  if (res.exitCode !== 0) return tracked;
  for (const rawEntry of res.stdout.split('\0')) {
    const cleaned = rawEntry.replace(/\\/g, '/');
    if (cleaned) tracked.add(cleaned);
  }
  return tracked;
}

async function captureDirtyGitPaths(repoRoot: string, runner: CommandRunner): Promise<Set<string>> {
  const res = await runner('git', ['status', '--porcelain', '-uall', '-z'], { cwd: repoRoot });
  const dirty = new Set<string>();
  if (res.exitCode !== 0) return dirty;
  const entries = res.stdout.split('\0');
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry.length < 4) continue;
    const statusCode = entry.slice(0, 2);
    const filePath = entry.slice(3).replace(/\\/g, '/');
    if (filePath) dirty.add(filePath);
    if (statusCode.includes('R') || statusCode.includes('C')) {
      const origPath = entries[i + 1]?.replace(/\\/g, '/');
      if (origPath) dirty.add(origPath);
      i += 1;
    }
  }
  return dirty;
}

async function commitCleanManagedMoves(args: {
  repoRoot: string;
  wikiRoot: string;
  flatMoves: FlatMovePlan[];
  indexRewrites: IndexRewritePlan[];
  trackedBefore: ReadonlySet<string>;
  dirtyBefore: ReadonlySet<string>;
  gitignoreChanged: boolean;
  runner: CommandRunner;
}): Promise<void> {
  const { repoRoot, wikiRoot, flatMoves, indexRewrites, trackedBefore, dirtyBefore, gitignoreChanged, runner } = args;
  const stagePaths: string[] = [];

  for (const move of flatMoves) {
    const repoRelOld = path.relative(repoRoot, move.srcAbs).split(path.sep).join('/');
    const repoRelNew = path.relative(repoRoot, move.dstAbs).split(path.sep).join('/');
    if (!trackedBefore.has(repoRelOld) || dirtyBefore.has(repoRelOld)) continue;
    stagePaths.push(repoRelOld, repoRelNew);
  }
  for (const rewrite of indexRewrites) {
    const repoRel = path.relative(repoRoot, rewrite.absPath).split(path.sep).join('/');
    if (!trackedBefore.has(repoRel) || dirtyBefore.has(repoRel)) continue;
    stagePaths.push(repoRel);
  }
  if (gitignoreChanged) {
    stagePaths.push('.gitignore');
  }

  if (stagePaths.length === 0) return;

  // Stage and check staged diff in chunks to avoid hitting ARG_MAX on large wikis.
  const CHUNK_SIZE = 200;
  let hasStagedChanges = false;
  for (let i = 0; i < stagePaths.length; i += CHUNK_SIZE) {
    const chunk = stagePaths.slice(i, i + CHUNK_SIZE);
    const addRes = await runner('git', ['add', '-A', '--', ...chunk], { cwd: repoRoot });
    if (addRes.exitCode !== 0) {
      log.warn('managed wiki migration staging failed', {
        wikiRoot,
        stderr: (addRes.stderr || addRes.stdout).trim(),
      });
      return;
    }
    if (!hasStagedChanges) {
      const diffCheck = await runner('git', ['diff', '--cached', '--quiet', '--', ...chunk], { cwd: repoRoot });
      if (diffCheck.exitCode !== 0) hasStagedChanges = true;
    }
  }

  if (!hasStagedChanges) return;

  const hasUserName = (await runner('git', ['config', '--get', 'user.name'], { cwd: repoRoot })).exitCode === 0;
  const hasUserEmail = (await runner('git', ['config', '--get', 'user.email'], { cwd: repoRoot })).exitCode === 0;
  const pathspecDir = await fs.mkdtemp(path.join(os.tmpdir(), 'diffwiki-pathspec-'));
  const pathspecFile = path.join(pathspecDir, 'paths.nul');
  try {
    await fs.writeFile(pathspecFile, `${stagePaths.join('\0')}\0`, 'utf8');
    const commitArgs = [
      ...(hasUserName ? [] : ['-c', 'user.name=diffwiki']),
      ...(hasUserEmail ? [] : ['-c', 'user.email=diffwiki@local']),
      'commit',
      '-m',
      'chore(migrate): convert articles to directory layout with colocated metadata',
      `--pathspec-from-file=${pathspecFile}`,
      '--pathspec-file-nul',
    ];
    const commitRes = await runner('git', commitArgs, { cwd: repoRoot });
    if (commitRes.exitCode !== 0) {
      log.warn('managed wiki migration commit skipped', {
        wikiRoot,
        stderr: (commitRes.stderr || commitRes.stdout).trim(),
      });
    }
  } finally {
    await fs.rm(pathspecDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function hasGitRepo(repoRoot: string): Promise<boolean> {
  return pathExists(path.join(repoRoot, '.git'));
}

async function ensureMetaGitignored(repoRoot: string): Promise<boolean> {
  const target = path.join(repoRoot, '.gitignore');
  const existing = (await pathExists(target)) ? await fs.readFile(target, 'utf8') : '';
  const lines = existing ? existing.split(/\r?\n/) : [];
  const required = ['**/.meta/attachments/', '**/.meta/local/'];
  const filtered = lines.filter((line) => {
    const t = line.trim();
    return t !== '.meta/' && t !== '**/.meta/' && t !== '/.meta/';
  });
  const missing = required.filter((entry) => !filtered.some((line) => line.trim() === entry));
  if (filtered.length === lines.length && missing.length === 0) {
    return false;
  }
  while (filtered.length > 0 && filtered[filtered.length - 1] === '') {
    filtered.pop();
  }
  const next = `${[...filtered, ...missing].join('\n')}\n`;
  await fs.writeFile(target, next, 'utf8');
  return true;
}

async function isDirectory(target: string): Promise<boolean> {
  try {
    return (await fs.stat(target)).isDirectory();
  } catch {
    return false;
  }
}

async function readDirSorted(dir: string): Promise<import('node:fs').Dirent[]> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries.sort((a, b) => a.name.localeCompare(b.name));
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return [];
    throw err;
  }
}

async function collectAllFilesRecursive(root: string, rel = ''): Promise<string[]> {
  const dir = rel ? path.join(root, rel) : root;
  const out: string[] = [];
  for (const entry of await readDirSorted(dir)) {
    if (entry.isSymbolicLink() || entry.name === '.git') continue;
    const childRel = rel ? path.join(rel, entry.name) : entry.name;
    if (entry.isDirectory()) {
      out.push(...(await collectAllFilesRecursive(root, childRel)));
    } else if (entry.isFile()) {
      out.push(childRel);
    }
  }
  return out;
}
