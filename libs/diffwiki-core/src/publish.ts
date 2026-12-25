import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { slugify, slugifyPath } from '@diffwiki/tsutils/slug';
import { AmbiguousDraftError, DiffwikiError, InvalidTargetError, WikiNotFoundError } from './errors';
import { defaultCommandRunner, resolveForge, tryResolveForge, type CommandRunner, type ForgeAdapter } from './forge';
import { parseArticle, patchArticle } from './frontmatter';
import { gitLsTree, gitRevParse, gitShow, invalidateTimestampCache } from './git';
import { listDrafts, resolveDraftRef } from './learning-pr';
import { getLogger } from './logger';
import { readProtectedProjectConfig } from './project';
import { extractArticleLinks } from './render';
import type { DraftSelector, PublishPageResult, WikiEntry } from './types';
import { assertWikiWritable, checkWikiWritePolicy, findWiki } from './wikis';
import { ensureManagedWorktree, pruneManagedWorktree } from './worktrees';

// types -----------------------------------------------------------------------

export interface PublishPageOptions {
  /** Target draft source (`personal`, `learning`, `pr`, `branch`). Omit to publish from personal branch (errors if unchanged on personal while open PRs modify slug). */
  selector?: DraftSelector;
  message?: string;
  actor?: string;
  forge?: ForgeAdapter;
  runner?: CommandRunner;
}

// api -------------------------------------------------------------------------

const log = getLogger('publish');
const INDEX_RE = /^(index|readme)\.mdx?$/i;
const IGNORED_META_RE = /(?:^|\/)\.meta\/(?:attachments|local)(?:\/|$)/;
const MAX_RECONCILE_RETRIES = 3;

/**
 * Publish a single article (`<slug>/index.md` + tracked `<slug>/.meta/`) from a
 * personal or shared learning draft into published `main` via an ephemeral
 * `publish/<slug>` PR, then reconcile all affected open `learning/*` PRs and
 * rebase the publisher's `user/<username>` branch while leaving other users'
 * personal branches untouched.
 */
export async function publishPage(wiki: string, slug: string, opts?: PublishPageOptions): Promise<PublishPageResult> {
  const entry = await findWiki(wiki);
  if (!entry) throw new WikiNotFoundError(wiki);
  assertWikiWritable(entry, 'publish');

  const runner = opts?.runner ?? defaultCommandRunner;
  const policy = await checkWikiWritePolicy(entry, { forge: opts?.forge, runner, actor: opts?.actor });
  if (!policy.allowed) {
    throw new DiffwikiError(policy.reason ?? `publish denied by origin/main:diffwiki.yaml policy for "${entry.slug}"`);
  }

  const cleanSlug = normaliseSlug(slug);
  const baseBranch = entry.source.defaultBranch ?? 'main';
  const hasRemote = Boolean(entry.source.remoteUrl);
  const forge = hasRemote ? (opts?.forge ?? resolveForge(entry.source.remoteUrl!, runner)) : undefined;
  if (forge) await forge.ensureAvailable();

  if (hasRemote) {
    await runGitChecked(entry.repoRoot, ['fetch', '--prune', 'origin'], runner);
  }

  const baseRef = hasRemote
    ? `refs/remotes/origin/${baseBranch}`
    : (await gitRevParse(entry.repoRoot, `refs/heads/${baseBranch}`, runner))
      ? `refs/heads/${baseBranch}`
      : 'HEAD';
  const baseSha = await gitRevParse(entry.repoRoot, baseRef, runner);
  if (!baseSha) {
    throw new DiffwikiError(`unable to resolve base ref "${baseRef}" for wiki "${entry.slug}"`);
  }

  // Ambiguity check when caller did not specify an explicit selector.
  if (!opts?.selector) {
    await assertUnambiguousPublish(entry.slug, cleanSlug, forge, runner);
  }

  const resolved = await resolveDraftRef(entry.slug, opts?.selector, { forge, runner });
  const repoRelDir = joinPosix(entry.subPath === '.' ? '' : entry.subPath, cleanSlug);
  const filesToPublish = await collectPublishFiles(
    entry,
    cleanSlug,
    repoRelDir,
    resolved.scope,
    resolved.branch,
    runner,
  );
  if (filesToPublish.length === 0) {
    throw new DiffwikiError(`article "${cleanSlug}" has no files to publish on "${resolved.branch}"`);
  }

  const { indexEntry, brokenLinkWarnings } = await preparePublishIndexContent(
    entry,
    cleanSlug,
    filesToPublish,
    baseRef,
    runner,
  );

  await ensureGitIdentity(entry.repoRoot, runner);
  const commitMsg = opts?.message?.trim() || `docs(${cleanSlug || entry.slug}): publish page`;
  const publishCommitSha = await createSinglePageCommit(
    entry.repoRoot,
    baseSha,
    repoRelDir,
    filesToPublish,
    commitMsg,
    runner,
  );

  // Local-only wiki (no remote): advance local baseBranch directly.
  if (!hasRemote || !forge) {
    return publishLocally({
      entry,
      cleanSlug,
      baseBranch,
      sourceBranch: resolved.branch,
      publishCommitSha,
      brokenLinkWarnings,
      runner,
    });
  }

  // Remote-linked wiki: push ephemeral publish/<slug> branch and open PR -> main.
  const suffix = crypto.randomBytes(3).toString('hex');
  const safeSlug = slugify(cleanSlug.replace(/\//g, '-')) || 'page';
  const publishBranch = `publish/${safeSlug}-${suffix}`;
  await runGitChecked(entry.repoRoot, ['push', 'origin', `${publishCommitSha}:refs/heads/${publishBranch}`], runner);

  const pr = await forge.createChangeRequest({
    headBranch: publishBranch,
    baseBranch,
    title: `publish(${cleanSlug || entry.slug}): ${indexEntry ? parseArticle(indexEntry.content.toString('utf8')).title || cleanSlug : cleanSlug}`,
    body: `Single-page publish of \`${cleanSlug || 'index'}\` from \`${resolved.branch}\` into \`${baseBranch}\`.`,
  });

  // Attempt to squash-merge on the remote. Protected repos requiring review stay `pending-review`.
  try {
    await forge.squashMergeChangeRequest({ number: pr.number });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    log.info('publish PR requires review or checks before merge', {
      wiki: entry.slug,
      slug: cleanSlug,
      prNumber: pr.number,
      detail,
    });
    return {
      wiki: entry.slug,
      slug: cleanSlug,
      sourceBranch: resolved.branch,
      prNumber: pr.number,
      prUrl: pr.url,
      status: 'pending-review',
      reconciledLearningBranches: [],
      rebasedPersonalBranch: false,
      brokenLinkWarnings,
    };
  }

  // Cleanup ephemeral publish/* branch (ignore failure if delete_branch_on_merge already deleted it).
  await runGit(entry.repoRoot, ['push', 'origin', '--delete', publishBranch], runner);
  await runGitChecked(entry.repoRoot, ['fetch', '--prune', 'origin'], runner);

  const newOriginBaseSha = await gitRevParse(entry.repoRoot, `refs/remotes/origin/${baseBranch}`, runner);
  if (newOriginBaseSha) {
    const cur = await currentShortBranch(entry.repoRoot, runner);
    if (cur !== baseBranch) {
      await runGit(entry.repoRoot, ['update-ref', `refs/heads/${baseBranch}`, newOriginBaseSha], runner);
    }
  }

  // Reconcile ALL affected open learning/* PRs touching `<slug>/` by merging origin/<baseBranch> forward.
  const reconciledLearningBranches = await reconcileAffectedLearningPrs(
    entry,
    baseBranch,
    repoRelDir,
    cleanSlug,
    forge,
    runner,
  );

  // Rebase the publisher's personal user/<username> branch onto origin/<baseBranch> (never touch user/<other>).
  const rebasedPersonalBranch = await rebasePersonalBranchOnto(
    entry,
    baseBranch,
    `refs/remotes/origin/${baseBranch}`,
    true,
    runner,
  );

  invalidateTimestampCache(entry.repoRoot);
  log.debug('published single page', {
    wiki: entry.slug,
    slug: cleanSlug,
    prNumber: pr.number,
    reconciled: reconciledLearningBranches.length,
    rebasedPersonalBranch,
  });

  return {
    wiki: entry.slug,
    slug: cleanSlug,
    sourceBranch: resolved.branch,
    prNumber: pr.number,
    prUrl: pr.url,
    status: 'published',
    reconciledLearningBranches,
    rebasedPersonalBranch,
    brokenLinkWarnings,
  };
}

// helpers ---------------------------------------------------------------------

async function assertUnambiguousPublish(
  wikiSlug: string,
  cleanSlug: string,
  forge: ForgeAdapter | undefined,
  runner: CommandRunner,
): Promise<void> {
  const drafts = await listDrafts(wikiSlug, { forge, runner });
  if (drafts.personal.changedSlugs.includes(cleanSlug)) return;
  const matchingLearning = drafts.learning.filter((pr) => pr.changedSlugs.includes(cleanSlug));
  if (matchingLearning.length > 0) {
    throw new AmbiguousDraftError(
      cleanSlug,
      matchingLearning.map((m) => ({ branch: m.branch, prNumber: m.prNumber, topic: m.topic })),
    );
  }
}

async function preparePublishIndexContent(
  entry: WikiEntry,
  cleanSlug: string,
  filesToPublish: StagedBlobFile[],
  baseRef: string,
  runner: CommandRunner,
): Promise<{ indexEntry?: StagedBlobFile; brokenLinkWarnings: string[] }> {
  const indexEntry = filesToPublish.find((f) => INDEX_RE.test(path.posix.basename(f.repoRelPath)));
  let brokenLinkWarnings: string[] = [];
  if (indexEntry) {
    const rawText = indexEntry.content.toString('utf8');
    const parsed = parseArticle(rawText);
    brokenLinkWarnings = await detectBrokenPublishedLinks(entry, cleanSlug, parsed.body, baseRef, runner);
    if (parsed.status === 'draft') {
      const publishedRaw = patchArticle(rawText, { status: undefined });
      indexEntry.content = Buffer.from(publishedRaw, 'utf8');
    }
  }
  return { indexEntry, brokenLinkWarnings };
}

async function publishLocally(args: {
  entry: WikiEntry;
  cleanSlug: string;
  baseBranch: string;
  sourceBranch: string;
  publishCommitSha: string;
  brokenLinkWarnings: string[];
  runner: CommandRunner;
}): Promise<PublishPageResult> {
  const { entry, cleanSlug, baseBranch, sourceBranch, publishCommitSha, brokenLinkWarnings, runner } = args;
  const current = await currentShortBranch(entry.repoRoot, runner);
  if (current === baseBranch) {
    await runGitChecked(entry.repoRoot, ['reset', '--hard', publishCommitSha], runner);
  } else {
    await runGitChecked(entry.repoRoot, ['update-ref', `refs/heads/${baseBranch}`, publishCommitSha], runner);
  }
  const rebasedPersonalBranch = await rebasePersonalBranchOnto(
    entry,
    baseBranch,
    `refs/heads/${baseBranch}`,
    false,
    runner,
  );
  invalidateTimestampCache(entry.repoRoot);
  return {
    wiki: entry.slug,
    slug: cleanSlug,
    sourceBranch,
    status: 'published',
    reconciledLearningBranches: [],
    rebasedPersonalBranch,
    brokenLinkWarnings,
  };
}

interface StagedBlobFile {
  repoRelPath: string;
  content: Buffer;
}

function normaliseSlug(raw: string): string {
  const trimmed = raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  if (!trimmed) throw new InvalidTargetError(raw, 'expected a non-empty article slug');
  if (/^(?:index|readme)\.mdx?$/i.test(trimmed)) return '';
  const cleaned = trimmed.replace(/\/(?:index|readme)\.mdx?$/i, '').replace(/\.mdx?$/i, '');
  if (!cleaned) return '';
  const segs = cleaned.split('/').filter(Boolean);
  if (segs.some((s) => s === '.' || s === '..' || s.startsWith('.'))) {
    throw new InvalidTargetError(raw, 'path traversal or dot-prefixed segment detected');
  }
  const slugged = slugifyPath(segs.join('/'));
  if (!slugged) throw new InvalidTargetError(raw, 'expected a valid article slug');
  return slugged;
}

function joinPosix(...parts: string[]): string {
  return parts.filter((p) => p && p !== '.').join('/');
}

async function collectPublishFiles(
  entry: WikiEntry,
  cleanSlug: string,
  repoRelDir: string,
  scope: 'personal' | 'learning' | 'branch',
  branch: string,
  runner: CommandRunner,
): Promise<StagedBlobFile[]> {
  if (scope === 'personal') {
    // Prefer working-tree files on disk when present (captures uncommitted local edits while skipping ignored .meta/local & attachments).
    const absDir = repoRelDir ? path.join(entry.repoRoot, repoRelDir) : entry.repoRoot;
    const diskFiles = await walkPublishableDiskFiles(entry.repoRoot, absDir, cleanSlug === '');
    if (diskFiles.length > 0) return diskFiles;
  }

  const refCandidates = [`refs/remotes/origin/${branch}`, `refs/heads/${branch}`];
  let sourceRef: string | undefined;
  for (const ref of refCandidates) {
    if (await gitRevParse(entry.repoRoot, ref, runner)) {
      sourceRef = ref;
      break;
    }
  }
  if (!sourceRef) {
    throw new DiffwikiError(`draft branch "${branch}" not found locally or on origin`);
  }

  const treeArgs = ['ls-tree', '-r', '--name-only', sourceRef];
  if (repoRelDir) treeArgs.push('--', repoRelDir);
  const lsRes = await runGitChecked(entry.repoRoot, treeArgs, runner);
  const relPaths = lsRes.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !IGNORED_META_RE.test(l))
    .filter((l) => (cleanSlug === '' ? isRootArticleFile(entry.subPath, l) : true));

  const out: StagedBlobFile[] = [];
  for (const rel of relPaths) {
    const content = await gitShow(entry.repoRoot, sourceRef, rel, runner);
    if (content !== undefined) {
      out.push({ repoRelPath: rel, content: Buffer.from(content, 'utf8') });
    }
  }
  return out;
}

function isRootArticleFile(subPath: string, repoRelPath: string): boolean {
  const prefix = subPath === '.' ? '' : `${subPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')}/`;
  const rel = prefix && repoRelPath.startsWith(prefix) ? repoRelPath.slice(prefix.length) : repoRelPath;
  return INDEX_RE.test(rel) || rel.startsWith('.meta/META.md') || rel.startsWith('.meta/records/');
}

async function walkPublishableDiskFiles(
  repoRoot: string,
  absDir: string,
  rootOnly: boolean,
): Promise<StagedBlobFile[]> {
  let entries: import('node:fs').Dirent[];
  try {
    entries = await fs.readdir(absDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: StagedBlobFile[] = [];
  for (const item of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (item.name === '.git') continue;
    const full = path.join(absDir, item.name);
    const repoRel = path.relative(repoRoot, full).split(path.sep).join('/');
    if (IGNORED_META_RE.test(repoRel)) continue;
    if (rootOnly && item.isDirectory() && item.name !== '.meta') continue;
    if (item.isDirectory()) {
      out.push(...(await walkPublishableDiskFiles(repoRoot, full, false)));
    } else if (item.isFile()) {
      if (rootOnly && !INDEX_RE.test(item.name) && !repoRel.includes('/.meta/') && !repoRel.startsWith('.meta/')) {
        continue;
      }
      const content = await fs.readFile(full);
      out.push({ repoRelPath: repoRel, content });
    }
  }
  return out;
}

async function detectBrokenPublishedLinks(
  entry: WikiEntry,
  slug: string,
  body: string,
  baseRef: string,
  runner: CommandRunner,
): Promise<string[]> {
  const links = await extractArticleLinks(body, { wiki: entry.slug, slug, isIndex: true });
  const warnings: string[] = [];
  for (const nodeId of links) {
    const slash = nodeId.indexOf('/');
    if (slash === -1) continue;
    const targetWiki = nodeId.slice(0, slash);
    const targetSlug = nodeId.slice(slash + 1);
    if (targetWiki !== entry.slug || targetSlug === slug) continue;
    const dirRel = joinPosix(entry.subPath === '.' ? '' : entry.subPath, targetSlug);
    const names = await gitLsTree(entry.repoRoot, baseRef, { dirPath: dirRel, runner });
    if (!names.some((n) => INDEX_RE.test(n))) {
      warnings.push(
        `Link target "${targetSlug}" does not exist on published ${entry.source.defaultBranch ?? 'main'} yet.`,
      );
    }
  }
  return warnings;
}

async function createSinglePageCommit(
  repoRoot: string,
  baseSha: string,
  repoRelDir: string,
  files: StagedBlobFile[],
  message: string,
  runner: CommandRunner,
): Promise<string> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'diffwiki-publish-idx-'));
  const tempIndex = path.join(tempDir, 'index');
  const idxEnv = { GIT_INDEX_FILE: tempIndex };
  try {
    await runGitChecked(repoRoot, ['read-tree', baseSha], runner, idxEnv);

    // Clear existing tracked files in `repoRelDir` from the temp index so deleted records don't linger.
    if (repoRelDir) {
      const existing = await runGit(repoRoot, ['ls-files', '--', repoRelDir], runner, idxEnv);
      const toRemove = existing.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (toRemove.length > 0) {
        await runGitChecked(repoRoot, ['update-index', '--force-remove', '--', ...toRemove], runner, idxEnv);
      }
    }

    for (const file of files) {
      const blobFile = path.join(tempDir, `blob-${crypto.randomBytes(6).toString('hex')}`);
      await fs.writeFile(blobFile, file.content);
      const hashOut = await runGitChecked(repoRoot, ['hash-object', '-w', blobFile], runner, idxEnv);
      const blobSha = hashOut.stdout.trim();
      await runGitChecked(
        repoRoot,
        ['update-index', '--add', '--cacheinfo', `100644,${blobSha},${file.repoRelPath}`],
        runner,
        idxEnv,
      );
    }

    const treeOut = await runGitChecked(repoRoot, ['write-tree'], runner, idxEnv);
    const treeSha = treeOut.stdout.trim();
    const commitOut = await runGitChecked(
      repoRoot,
      ['commit-tree', treeSha, '-p', baseSha, '-m', message],
      runner,
      idxEnv,
    );
    return commitOut.stdout.trim();
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

async function reconcileAffectedLearningPrs(
  entry: WikiEntry,
  baseBranch: string,
  repoRelDir: string,
  cleanSlug: string,
  forge: ForgeAdapter,
  runner: CommandRunner,
): Promise<string[]> {
  const protectedCfg = await readProtectedProjectConfig(entry.repoRoot, { baseBranch, runner }).catch(() => undefined);
  const branchPrefix = protectedCfg?.learning?.branchPrefix ?? 'learning/';
  const openPrs = await forge.listOpenChangeRequests({ headPrefix: branchPrefix, baseBranch }).catch(() => []);
  const originBaseRef = `refs/remotes/origin/${baseBranch}`;
  const reconciled: string[] = [];

  for (const pr of openPrs) {
    const branch = pr.headBranch;
    const remoteBranchRef = `refs/remotes/origin/${branch}`;
    if (!(await gitRevParse(entry.repoRoot, remoteBranchRef, runner))) continue;

    // Check whether this learning PR actually touches `repoRelDir`.
    const diffArgs = ['diff', '--name-only', `${originBaseRef}...${remoteBranchRef}`];
    if (repoRelDir) diffArgs.push('--', repoRelDir);
    const diffRes = await runGit(entry.repoRoot, diffArgs, runner);
    if (diffRes.exitCode !== 0 || !diffRes.stdout.trim()) continue;

    const worktreePath = await ensureManagedWorktree(entry, branch, { runner });
    await ensureGitIdentity(worktreePath, runner);

    for (let attempt = 1; attempt <= MAX_RECONCILE_RETRIES; attempt++) {
      await runGitChecked(worktreePath, ['fetch', '--prune', 'origin'], runner);
      await runGit(worktreePath, ['merge', '--ff-only', remoteBranchRef], runner);

      // Fast-forward-safe merge of origin/<baseBranch> into learning/<topic>, resolving `<slug>/` to published main.
      const mergeRes = await runGit(worktreePath, ['merge', '--no-commit', '--no-ff', originBaseRef], runner);
      if (mergeRes.exitCode !== 0) {
        // Resolve conflicts inside `<repoRelDir>/` strictly to `origin/<baseBranch>` (published truth).
        const unmerged = await runGit(worktreePath, ['diff', '--name-only', '--diff-filter=U'], runner);
        const conflictFiles = unmerged.stdout
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        const outsideSlug = conflictFiles.filter(
          (f) => repoRelDir && !f.startsWith(`${repoRelDir}/`) && f !== repoRelDir,
        );
        if (outsideSlug.length > 0) {
          await runGit(worktreePath, ['merge', '--abort'], runner);
          log.warn('skipped reconciling learning branch due to unrelated conflicts', {
            branch,
            outsideSlug,
          });
          break;
        }
      }

      // Explicitly force `<repoRelDir>/` in the merge result to match `origin/<baseBranch>` so `<slug>/` drops from PR diff!
      if (repoRelDir) {
        await runGit(worktreePath, ['rm', '-rf', '--ignore-unmatch', '--', repoRelDir], runner);
        await fs.rm(path.join(worktreePath, repoRelDir), { recursive: true, force: true });
        await runGitChecked(worktreePath, ['checkout', originBaseRef, '--', repoRelDir], runner);
      }

      const mergeHeadCheck = await runGit(worktreePath, ['rev-parse', '--verify', '--quiet', 'MERGE_HEAD'], runner);
      const hasStaged = (await runGit(worktreePath, ['diff', '--cached', '--quiet'], runner)).exitCode !== 0;
      if (mergeHeadCheck.exitCode === 0 || hasStaged) {
        await runGitChecked(
          worktreePath,
          ['commit', '-m', `chore(reconcile): drop published ${cleanSlug || 'index'} from ${branch}`],
          runner,
        );
      }

      // Fast-forward push (NEVER bare force-push on learning/**!)
      const pushRes = await runGit(worktreePath, ['push', 'origin', `HEAD:refs/heads/${branch}`], runner);
      if (pushRes.exitCode === 0) {
        reconciled.push(branch);
        // If zero files differ from origin/<baseBranch>, close the now-empty learning PR cleanly.
        const remaining = await runGit(worktreePath, ['diff', '--name-only', `${originBaseRef}...HEAD`], runner);
        const remainingFiles = remaining.stdout
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        if (remainingFiles.length === 0) {
          await forge.closeChangeRequest({ number: pr.number, deleteBranch: true }).catch(() => undefined);
          await pruneManagedWorktree(entry, branch, { runner });
        }
        break;
      }

      if (attempt === MAX_RECONCILE_RETRIES) {
        log.warn('reconciliation push exhausted retries for learning branch', { branch, stderr: pushRes.stderr });
      }
    }
  }

  return reconciled;
}

async function rebasePersonalBranchOnto(
  entry: WikiEntry,
  baseBranch: string,
  upstreamRef: string,
  pushRemote: boolean,
  runner: CommandRunner,
): Promise<boolean> {
  const cur = await currentShortBranch(entry.repoRoot, runner);
  if (!cur || !cur.startsWith('user/')) return false;

  const status = await runGit(entry.repoRoot, ['status', '--porcelain'], runner);
  let stashed = false;
  if (status.stdout.trim().length > 0) {
    const stashRes = await runGit(
      entry.repoRoot,
      ['stash', 'push', '--include-untracked', '-m', 'diffwiki-publish-rebase'],
      runner,
    );
    stashed = stashRes.exitCode === 0 && !/No local changes/i.test(stashRes.stdout);
  }

  const rebaseRes = await runGit(entry.repoRoot, ['rebase', '-X', 'ours', upstreamRef], runner);
  if (rebaseRes.exitCode !== 0) {
    await runGit(entry.repoRoot, ['rebase', '--abort'], runner);
    if (stashed) await runGit(entry.repoRoot, ['stash', 'pop'], runner);
    return false;
  }

  if (stashed) {
    const popRes = await runGit(entry.repoRoot, ['stash', 'pop'], runner);
    if (popRes.exitCode !== 0) {
      // Drop conflicting published file from working copy by preferring newly published upstream.
      await runGit(entry.repoRoot, ['checkout', '--ours', '--', '.'], runner);
      await runGit(entry.repoRoot, ['reset', 'HEAD'], runner);
    }
  }

  if (pushRemote && entry.source.remoteUrl) {
    const remotePersonal = `refs/remotes/origin/${cur}`;
    if (await gitRevParse(entry.repoRoot, remotePersonal, runner)) {
      await runGit(entry.repoRoot, ['push', '--force-with-lease', 'origin', cur], runner);
    }
  }

  log.debug('rebased publisher personal branch onto base', { wiki: entry.slug, branch: cur, baseBranch });
  return true;
}

async function currentShortBranch(repoRoot: string, runner: CommandRunner): Promise<string | undefined> {
  const res = await runGit(repoRoot, ['symbolic-ref', '--short', 'HEAD'], runner);
  return res.exitCode === 0 && res.stdout.trim() ? res.stdout.trim() : undefined;
}

async function ensureGitIdentity(repoRoot: string, runner: CommandRunner): Promise<void> {
  const name = await runGit(repoRoot, ['config', 'user.name'], runner);
  if (name.exitCode !== 0 || !name.stdout.trim()) {
    await runGitChecked(repoRoot, ['config', 'user.name', 'diffwiki'], runner);
  }
  const email = await runGit(repoRoot, ['config', 'user.email'], runner);
  if (email.exitCode !== 0 || !email.stdout.trim()) {
    await runGitChecked(repoRoot, ['config', 'user.email', 'diffwiki@users.noreply.github.com'], runner);
  }
}

async function runGit(cwd: string, args: string[], runner: CommandRunner, env?: NodeJS.ProcessEnv) {
  return runner('git', args, { cwd, env });
}

async function runGitChecked(cwd: string, args: string[], runner: CommandRunner, env?: NodeJS.ProcessEnv) {
  const res = await runGit(cwd, args, runner, env);
  if (res.exitCode !== 0) {
    throw new DiffwikiError(`git ${args.join(' ')} failed: ${(res.stderr || res.stdout).trim()}`);
  }
  return res;
}

export { tryResolveForge };
