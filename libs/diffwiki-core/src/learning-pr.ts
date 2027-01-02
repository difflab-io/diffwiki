import fs from 'node:fs/promises';
import path from 'node:path';
import { slugify, slugifyPath } from '@diffwiki/tsutils/slug';
import { readConfig, readProtectedProjectConfig } from './config';
import {
  ArticleNotFoundError,
  DiffwikiError,
  DraftConflictError,
  InvalidTargetError,
  WikiNotFoundError,
} from './errors';
import {
  defaultCommandRunner,
  resolveForge,
  tryResolveForge,
  type CommandRunner,
  type ForgeAdapter,
  type ForgeChangeRequestSummary,
} from './forge';
import { parseArticle, patchArticle, serializeArticle } from './frontmatter';
import { gitRevParse, invalidateTimestampCache } from '@diffwiki/tsutils/server/gitx';
import { createLibLogger } from '@diffwiki/tsutils/logx';
import { defineService, type BaseServiceDeps } from '@diffwiki/tsutils/service';
import { mirrorSavedArticle } from './meta';
import { UserService, type UserServiceApi } from './user';
import type {
  Audience,
  DiscardResult,
  DraftBranchInfo,
  DraftListResult,
  DraftSelector,
  LearningPrInfo,
  LearningPushResult,
  OverlapInfo,
  PublishStatus,
  ResolvedDraftRef,
  WikiEntry,
} from './types';
import { assertWikiWritable, checkWikiWritePolicy, findWiki } from './wikis';
import { ensureManagedWorktree, pruneManagedWorktree } from './worktrees';

// types -----------------------------------------------------------------------

export interface ResolveDraftRefOptions {
  forge?: ForgeAdapter;
  runner?: CommandRunner;
}

export interface ListDraftsOptions {
  scope?: 'all' | 'personal' | 'learning';
  topic?: string;
  fetch?: boolean;
  forge?: ForgeAdapter;
  runner?: CommandRunner;
}

export interface WriteDraftArticleOptions {
  selector?: DraftSelector;
  /** Create a new article (fails if already exists unless false). */
  create?: boolean;
  title?: string;
  body?: string;
  tags?: string[];
  audience?: Audience;
  status?: PublishStatus;
  /** Optimistic concurrency guard: must match current branch HEAD SHA when provided. */
  baseSha?: string;
  message?: string;
  /** Commit changes to the target branch (default true for shared learning/branch drafts, configurable for personal). */
  commit?: boolean;
  /** Push shared learning/branch drafts to origin & ensure PR exists (default true when remote exists). */
  push?: boolean;
  sessionId?: string;
  source?: 'local' | 'remote';
  prTitle?: string;
  prBody?: string;
  actor?: string;
  forge?: ForgeAdapter;
  runner?: CommandRunner;
}

export interface WriteDraftArticleResult {
  wiki: string;
  slug: string;
  branch: string;
  scope: 'personal' | 'learning' | 'branch';
  path: string;
  title: string;
  tags: string[];
  commitSha?: string;
  baseSha?: string;
  pushed: boolean;
  prNumber?: number;
  prUrl?: string;
}

export interface PushLearningTopicOptions {
  topic: string;
  /** Repo-relative or wiki-relative file/dir paths to include (optional when worktree already has edits). */
  paths?: string[];
  message: string;
  title?: string;
  body?: string;
  sessionId?: string;
  source?: 'local' | 'remote';
  actor?: string;
  forge?: ForgeAdapter;
  runner?: CommandRunner;
}

export interface DiscardDraftArticleOptions {
  selector?: DraftSelector;
  /** Force deletion of the article on the draft branch even when it exists on main. */
  deleteArticle?: boolean;
  message?: string;
  actor?: string;
  forge?: ForgeAdapter;
  runner?: CommandRunner;
}

export interface CoreDraftServiceDeps extends BaseServiceDeps {
  readonly user: UserServiceApi;
  readonly runner: CommandRunner;
  readonly forge?: ForgeAdapter;
}

export interface CoreDraftServiceApi {
  resolveRef(wiki: string, selector?: DraftSelector, opts?: ResolveDraftRefOptions): Promise<ResolvedDraftRef>;
  list(wiki: string, opts?: ListDraftsOptions): Promise<DraftListResult>;
  write(wiki: string, slug: string, opts: WriteDraftArticleOptions): Promise<WriteDraftArticleResult>;
  pushLearningTopic(wiki: string, opts: PushLearningTopicOptions): Promise<LearningPushResult>;
  discard(wiki: string, slug: string, opts?: DiscardDraftArticleOptions): Promise<DiscardResult>;
}

// api -------------------------------------------------------------------------

const log = createLibLogger('diffwiki', 'learning-pr');
const MAX_FF_PUSH_RETRIES = 3;

/** Resolve a `DraftSelector` (`personal` default, `learning`, `pr`, or `branch`) to a concrete Git branch and optional PR. */
export async function resolveDraftRef(
  wiki: string,
  selector?: DraftSelector,
  opts?: ResolveDraftRefOptions,
): Promise<ResolvedDraftRef> {
  const entry = await requireWiki(wiki);
  const runner = opts?.runner ?? defaultCommandRunner;
  const sel: DraftSelector = selector ?? { scope: 'personal' };
  const baseBranch = entry.source.defaultBranch ?? 'main';
  const protectedCfg = await readProtectedProjectConfig(entry.repoRoot, { baseBranch, runner }).catch(() => undefined);
  const branchPrefix = protectedCfg?.learning?.branchPrefix ?? 'learning/';

  if (sel.scope === 'personal') {
    return { scope: 'personal', branch: await resolvePersonalBranchName(entry, opts?.forge, runner) };
  }
  if (sel.scope === 'learning') {
    return resolveLearningSelector(entry, sel.topic, branchPrefix, baseBranch, opts?.forge, runner);
  }
  if (sel.scope === 'pr') {
    return resolvePrSelector(entry, sel.prNumber, branchPrefix, baseBranch, opts?.forge, runner);
  }
  return resolveBranchSelector(entry, sel.branch, branchPrefix, baseBranch, opts?.forge, runner);
}

/** List personal drafts, open rolling `learning/*` PRs, and any overlapping article slugs across drafts. */
export async function listDrafts(wiki: string, opts?: ListDraftsOptions): Promise<DraftListResult> {
  const entry = await requireWiki(wiki);
  const runner = opts?.runner ?? defaultCommandRunner;
  const baseBranch = entry.source.defaultBranch ?? 'main';
  const protectedCfg = await readProtectedProjectConfig(entry.repoRoot, { baseBranch, runner }).catch(() => undefined);
  const branchPrefix = protectedCfg?.learning?.branchPrefix ?? 'learning/';

  if (opts?.fetch && entry.source.remoteUrl) {
    await runner('git', ['fetch', '--prune', 'origin'], { cwd: entry.repoRoot });
  }

  const baseRef = await resolveBaseRef(entry, baseBranch, runner);
  const personalBranch = await resolvePersonalBranchName(entry, opts?.forge, runner);
  const personal = await inspectPersonalDraftBranch(entry, personalBranch, baseRef, runner);
  const learning =
    opts?.scope === 'personal'
      ? []
      : await collectLearningDrafts(entry, branchPrefix, baseBranch, baseRef, opts?.topic, opts?.forge, runner);

  return {
    wiki: entry.slug,
    baseBranch,
    personal,
    learning,
    overlaps: computeDraftOverlaps(personal, learning),
  };
}

/**
 * Create or update a draft article on the selected draft branch (`--personal` default
 * -> `user/<username>` locally with no learning PR, or `--learning <topic>` / `--pr` / `--branch`
 * via managed worktree with `baseSha` concurrency protection and fast-forward-safe push).
 */
export async function writeDraftArticle(
  wiki: string,
  slug: string,
  opts: WriteDraftArticleOptions = {},
): Promise<WriteDraftArticleResult> {
  const entry = await requireWiki(wiki);
  assertWikiWritable(entry, 'edit draft');
  const runner = opts.runner ?? defaultCommandRunner;
  await assertWritePolicyAllowed(entry, opts.forge, runner, opts.actor);

  const cleanSlug = normaliseArticleSlug(slug);
  const resolved = await resolveDraftRef(entry.slug, opts.selector, { forge: opts.forge, runner });
  const baseBranch = entry.source.defaultBranch ?? 'main';
  const hasGit = await pathExists(path.join(entry.repoRoot, '.git'));
  const workRepoRoot = await prepareDraftWorkRoot(entry, resolved, baseBranch, hasGit, runner);

  if (opts.baseSha && hasGit) await assertExpectedHeadSha(workRepoRoot, resolved.branch, opts.baseSha, runner);

  const contentRoot = entry.subPath === '.' ? workRepoRoot : path.join(workRepoRoot, entry.subPath);
  const articleFile = await resolveDraftFilePath(contentRoot, cleanSlug, opts.create === true);
  const nextRaw = await buildNextDraftMarkdown(articleFile, cleanSlug, opts);

  await fs.mkdir(path.dirname(articleFile), { recursive: true });
  await fs.writeFile(articleFile, nextRaw, 'utf8');
  await mirrorSavedArticle({ slug: entry.slug, path: contentRoot }, articleFile);
  invalidateTimestampCache(workRepoRoot);

  const parsed = parseArticle(nextRaw);
  const shouldCommit = opts.commit ?? resolved.scope !== 'personal';
  const syncOutcome =
    hasGit && shouldCommit
      ? await commitAndPushDraft({ entry, resolved, workRepoRoot, cleanSlug, baseBranch, opts, runner })
      : { pushed: false, prNumber: resolved.prNumber, prUrl: resolved.prUrl };

  const finalHead = hasGit ? await gitRevParse(workRepoRoot, 'HEAD', runner) : undefined;
  return buildWriteDraftResult(entry.slug, cleanSlug, resolved, articleFile, parsed, syncOutcome, finalHead);
}

/**
 * Push local or remote agent learning changes into a topic-isolated rolling
 * `learning/<topic>` PR. Always fetches and merges remote commits cleanly
 * (forbidding bare force-push on `learning/**`), tags commits with trailers,
 * and creates or updates one rolling PR per topic.
 */
export async function pushLearningTopic(wiki: string, opts: PushLearningTopicOptions): Promise<LearningPushResult> {
  const entry = await requireWiki(wiki);
  assertWikiWritable(entry, 'push learning topic');
  const runner = opts.runner ?? defaultCommandRunner;
  await assertWritePolicyAllowed(entry, opts.forge, runner, opts.actor);

  const topic = slugify(opts.topic);
  if (!topic) throw new InvalidTargetError(opts.topic, 'expected a non-empty learning topic name');

  const baseBranch = entry.source.defaultBranch ?? 'main';
  const protectedCfg = await readProtectedProjectConfig(entry.repoRoot, { baseBranch, runner }).catch(() => undefined);
  const branch = `${protectedCfg?.learning?.branchPrefix ?? 'learning/'}${topic}`;
  const worktreePath = await ensureManagedWorktree(entry, branch, { runner });
  await ensureGitIdentity(worktreePath, runner);

  let mergedRemoteCommits = entry.source.remoteUrl
    ? await mergeRemoteBranchIntoWorktree(worktreePath, branch, runner)
    : false;
  await stageLearningTopicPaths(entry, worktreePath, opts.paths, runner);
  await commitStagedIfAny(
    worktreePath,
    appendCommitTrailers(opts.message.trim(), opts.source ?? 'local', opts.sessionId),
    runner,
  );

  const remoteRes = entry.source.remoteUrl
    ? await pushAndEnsureLearningPr(entry, worktreePath, branch, baseBranch, topic, opts, runner)
    : { pushed: false, prCreated: false, mergedRemote: false };
  mergedRemoteCommits = mergedRemoteCommits || remoteRes.mergedRemote;
  const commitSha = remoteRes.commitSha ?? (await gitRevParse(worktreePath, 'HEAD', runner));

  invalidateTimestampCache(entry.repoRoot);
  log.debug('pushed learning topic', {
    wiki: entry.slug,
    topic,
    branch,
    pushed: remoteRes.pushed,
    prNumber: remoteRes.prNumber,
    prCreated: remoteRes.prCreated,
  });
  return {
    wiki: entry.slug,
    topic,
    branch,
    ...(commitSha ? { commitSha } : {}),
    pushed: remoteRes.pushed,
    ...(remoteRes.prNumber !== undefined ? { prNumber: remoteRes.prNumber } : {}),
    ...(remoteRes.prUrl ? { prUrl: remoteRes.prUrl } : {}),
    prCreated: remoteRes.prCreated,
    mergedRemoteCommits,
  };
}

/**
 * Discard a single article's changes from a personal or shared learning draft branch.
 * Reverts `<slug>/` to `origin/<baseBranch>` (or removes it when newly created),
 * pushes fast-forward on shared PR branches, and closes the PR if no diff remains.
 */
export async function discardDraftArticle(
  wiki: string,
  slug: string,
  opts?: DiscardDraftArticleOptions,
): Promise<DiscardResult> {
  const entry = await requireWiki(wiki);
  assertWikiWritable(entry, 'discard draft');
  const runner = opts?.runner ?? defaultCommandRunner;
  await assertWritePolicyAllowed(entry, opts?.forge, runner, opts?.actor);

  const cleanSlug = normaliseArticleSlug(slug);
  const resolved = await resolveDraftRef(entry.slug, opts?.selector, { forge: opts?.forge, runner });
  const baseBranch = entry.source.defaultBranch ?? 'main';
  const baseRef = await resolveBaseRef(entry, baseBranch, runner);

  const workRepoRoot =
    resolved.scope === 'personal' ? entry.repoRoot : await ensureManagedWorktree(entry, resolved.branch, { runner });
  const repoRelDir = joinPosix(entry.subPath === '.' ? '' : entry.subPath, cleanSlug);
  const action = await applyArticleDiscard(workRepoRoot, repoRelDir, baseRef, Boolean(opts?.deleteArticle), runner);

  const syncRes = (await pathExists(path.join(workRepoRoot, '.git')))
    ? await finalizeDiscardCommitAndRemote({
        entry,
        resolved,
        workRepoRoot,
        repoRelDir,
        cleanSlug,
        baseRef,
        action,
        opts,
        runner,
      })
    : { pushed: false, prClosed: false };

  invalidateTimestampCache(entry.repoRoot);
  return {
    wiki: entry.slug,
    slug: cleanSlug,
    branch: resolved.branch,
    action,
    ...(syncRes.commitSha ? { commitSha: syncRes.commitSha } : {}),
    pushed: syncRes.pushed,
    prClosed: syncRes.prClosed,
    ...(resolved.prNumber !== undefined ? { prNumber: resolved.prNumber } : {}),
  };
}

export const CoreDraftService = defineService<CoreDraftServiceDeps, CoreDraftServiceApi>({
  name: 'draft',
  defaults: () => ({
    user: UserService.default,
    runner: defaultCommandRunner,
  }),
  create: ({ deps, logger }) => ({
    resolveRef: (wiki, selector, opts) =>
      resolveDraftRef(wiki, selector, { runner: deps.runner, forge: deps.forge, ...opts }),

    async list(wiki, opts) {
      const result = await listDrafts(wiki, { runner: deps.runner, forge: deps.forge, ...opts });
      logger.debug('draft.listed', {
        wiki,
        personalChanged: result.personal.changedSlugs.length,
        learningCount: result.learning.length,
        overlaps: result.overlaps.length,
      });
      return result;
    },

    async write(wiki, slug, opts) {
      const result = await writeDraftArticle(wiki, slug, { runner: deps.runner, forge: deps.forge, ...opts });
      logger.debug('draft.written', {
        wiki,
        slug,
        branch: result.branch,
        scope: result.scope,
        pushed: result.pushed,
        prNumber: result.prNumber,
      });
      return result;
    },

    async pushLearningTopic(wiki, opts) {
      const result = await pushLearningTopic(wiki, { runner: deps.runner, forge: deps.forge, ...opts });
      logger.debug('draft.learning_topic.pushed', {
        wiki,
        topic: opts.topic,
        branch: result.branch,
        pushed: result.pushed,
        prNumber: result.prNumber,
      });
      return result;
    },

    async discard(wiki, slug, opts) {
      const result = await discardDraftArticle(wiki, slug, { runner: deps.runner, forge: deps.forge, ...opts });
      logger.debug('draft.discarded', {
        wiki,
        slug,
        branch: result.branch,
        action: result.action,
        prClosed: result.prClosed,
      });
      return result;
    },
  }),
});

// helpers ---------------------------------------------------------------------

function buildWriteDraftResult(
  wiki: string,
  slug: string,
  resolved: ResolvedDraftRef,
  articleFile: string,
  parsed: ReturnType<typeof parseArticle>,
  syncOutcome: { commitSha?: string; pushed: boolean; prNumber?: number; prUrl?: string },
  finalHead: string | undefined,
): WriteDraftArticleResult {
  return {
    wiki,
    slug,
    branch: resolved.branch,
    scope: resolved.scope,
    path: articleFile,
    title: parsed.title || leafTitle(slug),
    tags: parsed.tags,
    ...(syncOutcome.commitSha ? { commitSha: syncOutcome.commitSha } : {}),
    ...(finalHead ? { baseSha: finalHead } : {}),
    pushed: syncOutcome.pushed,
    ...(syncOutcome.prNumber !== undefined ? { prNumber: syncOutcome.prNumber } : {}),
    ...(syncOutcome.prUrl ? { prUrl: syncOutcome.prUrl } : {}),
  };
}

async function assertWritePolicyAllowed(
  entry: WikiEntry,
  forge: ForgeAdapter | undefined,
  runner: CommandRunner,
  actor: string | undefined,
): Promise<void> {
  const policy = await checkWikiWritePolicy(entry, { forge, runner, actor });
  if (!policy.allowed) {
    throw new DiffwikiError(policy.reason ?? `write denied by origin/main:diffwiki.yaml policy for "${entry.slug}"`);
  }
}

async function assertExpectedHeadSha(
  workRepoRoot: string,
  branch: string,
  baseSha: string,
  runner: CommandRunner,
): Promise<void> {
  const currentHead = await gitRevParse(workRepoRoot, 'HEAD', runner);
  if (currentHead && currentHead !== baseSha) {
    throw new DraftConflictError(branch, baseSha, currentHead);
  }
}

async function lookupOpenPrForBranch(
  entry: WikiEntry,
  branch: string,
  baseBranch: string,
  explicitForge: ForgeAdapter | undefined,
  runner: CommandRunner,
): Promise<{ prNumber?: number; prUrl?: string }> {
  const forge = resolveOptionalForge(entry, explicitForge, runner);
  if (!forge) return {};
  const open = await forge.findOpenChangeRequest({ headBranch: branch, baseBranch }).catch(() => null);
  return open ? { prNumber: open.number, prUrl: open.url } : {};
}

async function resolveLearningSelector(
  entry: WikiEntry,
  rawTopic: string,
  branchPrefix: string,
  baseBranch: string,
  explicitForge: ForgeAdapter | undefined,
  runner: CommandRunner,
): Promise<ResolvedDraftRef> {
  const topicSlug = slugify(rawTopic);
  if (!topicSlug) throw new InvalidTargetError(rawTopic, 'expected a non-empty learning topic name');
  const branch = `${branchPrefix}${topicSlug}`;
  const pr = await lookupOpenPrForBranch(entry, branch, baseBranch, explicitForge, runner);
  return { scope: 'learning', branch, topic: topicSlug, ...pr };
}

async function resolvePrSelector(
  entry: WikiEntry,
  prNumber: number,
  branchPrefix: string,
  baseBranch: string,
  explicitForge: ForgeAdapter | undefined,
  runner: CommandRunner,
): Promise<ResolvedDraftRef> {
  if (!Number.isInteger(prNumber) || prNumber <= 0) {
    throw new InvalidTargetError(String(prNumber), 'expected a positive pull request number');
  }
  const forge = resolveOptionalForge(entry, explicitForge, runner);
  if (!forge) throw new DiffwikiError(`wiki "${entry.slug}" has no remote forge to look up PR #${prNumber}`);
  const prs = await forge.listOpenChangeRequests({ baseBranch });
  const found = prs.find((p) => p.number === prNumber);
  if (!found) throw new DiffwikiError(`open pull request #${prNumber} not found for wiki "${entry.slug}"`);
  const isLearning = found.headBranch.startsWith(branchPrefix);
  const topic = isLearning ? found.headBranch.slice(branchPrefix.length) : undefined;
  return {
    scope: isLearning ? 'learning' : 'branch',
    branch: found.headBranch,
    ...(topic ? { topic } : {}),
    prNumber: found.number,
    prUrl: found.url,
  };
}

async function resolveBranchSelector(
  entry: WikiEntry,
  branchInput: string,
  branchPrefix: string,
  baseBranch: string,
  explicitForge: ForgeAdapter | undefined,
  runner: CommandRunner,
): Promise<ResolvedDraftRef> {
  const rawBranch = branchInput.trim();
  if (!rawBranch || /\s|\.\.|[\0~^:?*[\\]/.test(rawBranch)) {
    throw new InvalidTargetError(branchInput, 'expected a valid Git branch name');
  }
  const scope: ResolvedDraftRef['scope'] = rawBranch.startsWith('user/')
    ? 'personal'
    : rawBranch.startsWith(branchPrefix)
      ? 'learning'
      : 'branch';
  const topic = scope === 'learning' ? rawBranch.slice(branchPrefix.length) : undefined;
  const pr = await lookupOpenPrForBranch(entry, rawBranch, baseBranch, explicitForge, runner);
  return { scope, branch: rawBranch, ...(topic ? { topic } : {}), ...pr };
}

async function resolvePreferredBranchRef(
  repoRoot: string,
  branch: string,
  runner: CommandRunner,
): Promise<string | undefined> {
  const remoteRef = `refs/remotes/origin/${branch}`;
  if (await gitRevParse(repoRoot, remoteRef, runner)) return remoteRef;
  const localRef = `refs/heads/${branch}`;
  return (await gitRevParse(repoRoot, localRef, runner)) ? localRef : undefined;
}

async function collectLearningDrafts(
  entry: WikiEntry,
  branchPrefix: string,
  baseBranch: string,
  baseRef: string | undefined,
  topicFilter: string | undefined,
  explicitForge: ForgeAdapter | undefined,
  runner: CommandRunner,
): Promise<LearningPrInfo[]> {
  const targetTopic = topicFilter ? slugify(topicFilter) : undefined;
  const forge = resolveOptionalForge(entry, explicitForge, runner);
  const openPrs: ForgeChangeRequestSummary[] = forge
    ? await forge.listOpenChangeRequests({ headPrefix: branchPrefix, baseBranch }).catch(() => [])
    : [];

  const learning: LearningPrInfo[] = [];
  const seenBranches = new Set<string>();
  for (const pr of openPrs) {
    const item = await buildPrLearningInfo(entry, pr, branchPrefix, baseRef, targetTopic, runner);
    if (!item) continue;
    seenBranches.add(pr.headBranch);
    learning.push(item);
  }

  for (const branch of await listBranchesWithPrefix(entry.repoRoot, branchPrefix, runner)) {
    if (seenBranches.has(branch)) continue;
    const item = await buildBranchLearningInfo(entry, branch, branchPrefix, baseRef, targetTopic, runner);
    if (item) learning.push(item);
  }
  return learning;
}

async function buildPrLearningInfo(
  entry: WikiEntry,
  pr: ForgeChangeRequestSummary,
  branchPrefix: string,
  baseRef: string | undefined,
  targetTopic: string | undefined,
  runner: CommandRunner,
): Promise<LearningPrInfo | undefined> {
  const topic = pr.headBranch.startsWith(branchPrefix) ? pr.headBranch.slice(branchPrefix.length) : pr.headBranch;
  if (targetTopic && topic !== targetTopic) return undefined;
  const ref = await resolvePreferredBranchRef(entry.repoRoot, pr.headBranch, runner);
  const baseSha = ref ? await gitRevParse(entry.repoRoot, ref, runner) : undefined;
  const changedSlugs = ref && baseRef ? await listChangedSlugsBetween(entry, baseRef, ref, runner) : [];
  return {
    topic,
    branch: pr.headBranch,
    prNumber: pr.number,
    prUrl: pr.url,
    title: pr.title,
    conflictFree: pr.conflictFree,
    ...(baseSha ? { baseSha } : {}),
    changedSlugs,
  };
}

async function buildBranchLearningInfo(
  entry: WikiEntry,
  branch: string,
  branchPrefix: string,
  baseRef: string | undefined,
  targetTopic: string | undefined,
  runner: CommandRunner,
): Promise<LearningPrInfo | undefined> {
  const topic = branch.slice(branchPrefix.length);
  if (targetTopic && topic !== targetTopic) return undefined;
  const ref = (await resolvePreferredBranchRef(entry.repoRoot, branch, runner)) ?? `refs/heads/${branch}`;
  const changedSlugs = baseRef ? await listChangedSlugsBetween(entry, baseRef, ref, runner) : [];
  if (changedSlugs.length === 0) return undefined;
  const baseSha = await gitRevParse(entry.repoRoot, ref, runner);
  return { topic, branch, conflictFree: true, ...(baseSha ? { baseSha } : {}), changedSlugs };
}

async function mergeRemoteBranchIntoWorktree(
  worktreePath: string,
  branch: string,
  runner: CommandRunner,
): Promise<boolean> {
  await runGitChecked(worktreePath, ['fetch', '--prune', 'origin'], runner);
  const remoteRef = `refs/remotes/origin/${branch}`;
  if (!(await gitRevParse(worktreePath, remoteRef, runner))) return false;
  const mergeOut = await runGit(worktreePath, ['merge', '--no-edit', remoteRef], runner);
  if (mergeOut.exitCode !== 0) {
    await runGit(worktreePath, ['merge', '--abort'], runner);
    throw new DiffwikiError(
      `cannot cleanly merge remote human/agent commits on "${branch}": ${(mergeOut.stderr || mergeOut.stdout).trim()}`,
    );
  }
  return !/Already up to date/i.test(mergeOut.stdout);
}

async function stageLearningTopicPaths(
  entry: WikiEntry,
  worktreePath: string,
  paths: string[] | undefined,
  runner: CommandRunner,
): Promise<void> {
  if (!paths || paths.length === 0) {
    await runGitChecked(worktreePath, ['add', '-A'], runner);
    return;
  }
  for (const rawRel of paths) {
    const rel = normaliseRepoRelPath(entry, rawRel);
    const src = path.join(entry.repoRoot, rel);
    const dst = path.join(worktreePath, rel);
    if (worktreePath !== entry.repoRoot && (await pathExists(src))) {
      await fs.mkdir(path.dirname(dst), { recursive: true });
      await fs.cp(src, dst, { recursive: true, force: true });
    }
    await runGitChecked(worktreePath, ['add', '--', rel], runner);
  }
}

async function commitStagedIfAny(
  worktreePath: string,
  message: string,
  runner: CommandRunner,
): Promise<string | undefined> {
  const hasStaged = (await runGit(worktreePath, ['diff', '--cached', '--quiet'], runner)).exitCode !== 0;
  if (!hasStaged) return undefined;
  await runGitChecked(worktreePath, ['commit', '-m', message], runner);
  return gitRevParse(worktreePath, 'HEAD', runner);
}

async function pushAndEnsureLearningPr(
  entry: WikiEntry,
  worktreePath: string,
  branch: string,
  baseBranch: string,
  topic: string,
  opts: PushLearningTopicOptions,
  runner: CommandRunner,
): Promise<{
  commitSha?: string;
  pushed: boolean;
  prNumber?: number;
  prUrl?: string;
  prCreated: boolean;
  mergedRemote: boolean;
}> {
  const baseRef = (await resolveBaseRef(entry, baseBranch, runner)) ?? `refs/remotes/origin/${baseBranch}`;
  if ((await countCommits(worktreePath, baseRef, 'HEAD', runner)) === 0) {
    return { pushed: false, prCreated: false, mergedRemote: false };
  }
  const pushRes = await pushFastForwardWithRetry(worktreePath, branch, runner);
  const forge = opts.forge ?? resolveForge(entry.source.remoteUrl!, runner);
  await forge.ensureAvailable();
  const ensured = await ensureLearningChangeRequest({
    forge,
    branch,
    baseBranch,
    topic,
    wikiSlug: entry.slug,
    title: opts.title,
    body: opts.body,
  });
  return {
    commitSha: pushRes.headSha,
    pushed: true,
    prNumber: ensured.number,
    prUrl: ensured.url,
    prCreated: ensured.created,
    mergedRemote: pushRes.mergedRemote,
  };
}

async function applyArticleDiscard(
  workRepoRoot: string,
  repoRelDir: string,
  baseRef: string | undefined,
  deleteArticle: boolean,
  runner: CommandRunner,
): Promise<'reverted' | 'deleted'> {
  const absArticleDir = path.join(workRepoRoot, repoRelDir);
  const existsOnBase =
    Boolean(baseRef) &&
    (await runGit(workRepoRoot, ['ls-tree', '-r', '--name-only', baseRef!, '--', repoRelDir], runner)).stdout.trim()
      .length > 0;
  await runGit(workRepoRoot, ['rm', '-rf', '--ignore-unmatch', '--', repoRelDir], runner);
  await fs.rm(absArticleDir, { recursive: true, force: true });
  if (deleteArticle || !existsOnBase) return 'deleted';
  await runGitChecked(workRepoRoot, ['checkout', baseRef!, '--', repoRelDir], runner);
  return 'reverted';
}

async function restoreRootMetaIfOnlyRemaining(
  workRepoRoot: string,
  rootMetaRel: string,
  repoRelDir: string,
  baseRef: string,
  runner: CommandRunner,
): Promise<void> {
  const stagedAndHeadDiff = await listChangedFilesBetween(workRepoRoot, baseRef, 'HEAD', runner);
  const cachedDiffRes = await runGit(workRepoRoot, ['diff', '--cached', '--name-only'], runner);
  const cachedFiles = cachedDiffRes.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const nonRootMetaRemaining = [...new Set([...stagedAndHeadDiff, ...cachedFiles])].filter(
    (f) => f !== rootMetaRel && !f.startsWith(`${repoRelDir}/`),
  );
  if (nonRootMetaRemaining.length > 0) return;
  const hasBaseRootMeta =
    (await runGit(workRepoRoot, ['cat-file', '-e', `${baseRef}:${rootMetaRel}`], runner)).exitCode === 0;
  if (hasBaseRootMeta) {
    await runGit(workRepoRoot, ['checkout', baseRef, '--', rootMetaRel], runner);
  } else {
    await runGit(workRepoRoot, ['rm', '-f', '--ignore-unmatch', '--', rootMetaRel], runner);
    await fs.rm(path.join(workRepoRoot, rootMetaRel), { force: true }).catch(() => undefined);
  }
  await runGit(workRepoRoot, ['add', '-A', '--', rootMetaRel], runner);
}

async function finalizeDiscardCommitAndRemote(ctx: {
  entry: WikiEntry;
  resolved: ResolvedDraftRef;
  workRepoRoot: string;
  repoRelDir: string;
  cleanSlug: string;
  baseRef: string | undefined;
  action: 'reverted' | 'deleted';
  opts: DiscardDraftArticleOptions | undefined;
  runner: CommandRunner;
}): Promise<{ commitSha?: string; pushed: boolean; prClosed: boolean }> {
  const { entry, resolved, workRepoRoot, repoRelDir, cleanSlug, baseRef, action, opts, runner } = ctx;
  await ensureGitIdentity(workRepoRoot, runner);
  await runGit(workRepoRoot, ['add', '-A', '--', repoRelDir], runner);
  if (baseRef) {
    const rootMetaRel = joinPosix(entry.subPath === '.' ? '' : entry.subPath, '.meta', 'META.md');
    await restoreRootMetaIfOnlyRemaining(workRepoRoot, rootMetaRel, repoRelDir, baseRef, runner);
  }
  const msg =
    opts?.message?.trim() || `${action === 'deleted' ? 'chore(draft): remove' : 'chore(draft): discard'} ${cleanSlug}`;
  let commitSha = await commitStagedIfAny(workRepoRoot, msg, runner);
  let pushed = false;
  let prClosed = false;

  if (resolved.scope !== 'personal' && entry.source.remoteUrl) {
    const remaining = baseRef ? await listChangedFilesBetween(workRepoRoot, baseRef, 'HEAD', runner) : [];
    const forge = resolveOptionalForge(entry, opts?.forge, runner);
    if (remaining.length === 0) {
      if (forge && resolved.prNumber !== undefined) {
        await forge.closeChangeRequest({ number: resolved.prNumber, deleteBranch: true });
        prClosed = true;
      } else {
        await runGit(workRepoRoot, ['push', 'origin', '--delete', resolved.branch], runner);
      }
      await pruneManagedWorktree(entry, resolved.branch, { runner });
    } else {
      const pushRes = await pushFastForwardWithRetry(workRepoRoot, resolved.branch, runner);
      pushed = true;
      commitSha = pushRes.headSha;
    }
  }
  return { commitSha, pushed, prClosed };
}

async function prepareDraftWorkRoot(
  entry: WikiEntry,
  resolved: ResolvedDraftRef,
  baseBranch: string,
  hasGit: boolean,
  runner: CommandRunner,
): Promise<string> {
  if (resolved.scope === 'personal') {
    if (hasGit && (await gitRevParse(entry.repoRoot, 'HEAD', runner))) {
      const cur = await currentShortBranch(entry.repoRoot, runner);
      if (cur === baseBranch || cur === 'main' || cur === 'master') {
        await runGitChecked(entry.repoRoot, ['checkout', '-B', resolved.branch], runner);
      }
    }
    return entry.repoRoot;
  }
  if (!hasGit) {
    throw new DiffwikiError(`wiki "${entry.slug}" is not a Git repository; cannot edit branch "${resolved.branch}"`);
  }
  return ensureManagedWorktree(entry, resolved.branch, { runner });
}

function buildPatchFields(opts: WriteDraftArticleOptions): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  if (opts.title !== undefined) {
    if (!opts.title.trim()) throw new InvalidTargetError(opts.title, 'title cannot be empty');
    fields.title = opts.title.trim();
  }
  if (opts.tags !== undefined) fields.tags = Array.from(new Set(opts.tags));
  if (opts.audience !== undefined) fields.audience = opts.audience === 'public' ? undefined : opts.audience;
  if (opts.status !== undefined) fields.status = opts.status === 'published' ? undefined : opts.status;
  return fields;
}

async function buildNextDraftMarkdown(
  articleFile: string,
  cleanSlug: string,
  opts: WriteDraftArticleOptions,
): Promise<string> {
  if (!opts.create) {
    const existing = await fs.readFile(articleFile, 'utf8').catch(() => undefined);
    if (existing !== undefined) return patchArticle(existing, buildPatchFields(opts), opts.body);
  }
  const title = opts.title?.trim() || leafTitle(cleanSlug);
  const body = opts.body ?? `# ${title}\n`;
  return serializeArticle({
    title,
    tags: opts.tags ?? [],
    body,
    audience: opts.audience,
    status: opts.create ? (opts.status ?? 'draft') : opts.status,
  });
}

async function commitAndPushDraft(args: {
  entry: WikiEntry;
  resolved: ResolvedDraftRef;
  workRepoRoot: string;
  cleanSlug: string;
  baseBranch: string;
  opts: WriteDraftArticleOptions;
  runner: CommandRunner;
}): Promise<{ commitSha?: string; pushed: boolean; prNumber?: number; prUrl?: string }> {
  const { entry, resolved, workRepoRoot, cleanSlug, baseBranch, opts, runner } = args;
  await ensureGitIdentity(workRepoRoot, runner);
  const repoRelDir = joinPosix(entry.subPath === '.' ? '' : entry.subPath, cleanSlug);
  await runGitChecked(workRepoRoot, ['add', '--', repoRelDir], runner);
  const rootMeta = joinPosix(entry.subPath === '.' ? '' : entry.subPath, '.meta', 'META.md');
  if (await pathExists(path.join(workRepoRoot, rootMeta))) {
    await runGit(workRepoRoot, ['add', '--', rootMeta], runner);
  }

  const hasStaged = (await runGit(workRepoRoot, ['diff', '--cached', '--quiet'], runner)).exitCode !== 0;
  if (hasStaged) {
    const subject = opts.message?.trim() || `docs(${cleanSlug || entry.slug}): update draft`;
    const fullMessage = appendCommitTrailers(subject, opts.source, opts.sessionId);
    await runGitChecked(workRepoRoot, ['commit', '-m', fullMessage], runner);
  }
  let commitSha = await gitRevParse(workRepoRoot, 'HEAD', runner);
  let pushed = false;
  let prNumber = resolved.prNumber;
  let prUrl = resolved.prUrl;

  const shouldPush = opts.push ?? resolved.scope !== 'personal';
  if (shouldPush && entry.source.remoteUrl) {
    if (resolved.scope === 'personal') {
      await runGitChecked(workRepoRoot, ['push', '--force-with-lease', 'origin', resolved.branch], runner);
      pushed = true;
    } else {
      const pushRes = await pushFastForwardWithRetry(workRepoRoot, resolved.branch, runner);
      pushed = true;
      commitSha = pushRes.headSha;
      const forge = resolveOptionalForge(entry, opts.forge, runner);
      if (forge) {
        const ensured = await ensureLearningChangeRequest({
          forge,
          branch: resolved.branch,
          baseBranch,
          topic: resolved.topic ?? resolved.branch,
          wikiSlug: entry.slug,
          title: opts.prTitle,
          body: opts.prBody,
        });
        prNumber = ensured.number;
        prUrl = ensured.url;
      }
    }
  }
  return { commitSha, pushed, prNumber, prUrl };
}

async function requireWiki(slug: string): Promise<WikiEntry> {
  const entry = await findWiki(slug);
  if (!entry) throw new WikiNotFoundError(slug);
  return entry;
}

function resolveOptionalForge(
  entry: Pick<WikiEntry, 'source'>,
  explicit: ForgeAdapter | undefined,
  runner: CommandRunner,
): ForgeAdapter | null {
  if (explicit) return explicit;
  if (!entry.source.remoteUrl) return null;
  return tryResolveForge(entry.source.remoteUrl, runner);
}

function normaliseArticleSlug(raw: string): string {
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

function normaliseRepoRelPath(entry: Pick<WikiEntry, 'subPath'>, rawPath: string): string {
  const cleaned = rawPath
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  if (!cleaned || cleaned.split('/').some((p) => p === '..')) {
    throw new InvalidTargetError(rawPath, 'expected a relative path inside the wiki repository');
  }
  if (entry.subPath !== '.' && !cleaned.startsWith(`${entry.subPath}/`) && cleaned !== entry.subPath) {
    return `${entry.subPath}/${cleaned}`;
  }
  return cleaned;
}

function leafTitle(slug: string): string {
  const leaf = slug.split('/').pop() ?? slug;
  return leaf
    .split('-')
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
}

function joinPosix(...parts: string[]): string {
  return parts.filter((p) => p && p !== '.').join('/');
}

async function resolveDraftFilePath(contentRoot: string, slug: string, createOnly: boolean): Promise<string> {
  const dir = slug ? path.join(contentRoot, slug) : contentRoot;
  for (const name of ['index.mdx', 'index.md', 'README.mdx', 'README.md']) {
    const candidate = path.join(dir, name);
    if (await pathExists(candidate)) {
      if (createOnly) throw new DiffwikiError(`draft article "${slug || 'index'}" already exists at ${candidate}`);
      return candidate;
    }
  }
  return path.join(dir, 'index.md');
}

async function resolvePersonalBranchName(
  entry: Pick<WikiEntry, 'repoRoot' | 'source'>,
  forge: ForgeAdapter | undefined,
  runner: CommandRunner,
): Promise<string> {
  const cur = await currentShortBranch(entry.repoRoot, runner);
  if (cur && cur.startsWith('user/')) return cur;
  const config = await readConfig();
  if (config.syncUser?.trim()) return `user/${sanitizeUser(config.syncUser)}`;
  const activeForge = resolveOptionalForge(entry, forge, runner);
  if (activeForge) {
    const user = await activeForge.resolveDefaultUser().catch(() => undefined);
    if (user?.trim()) return `user/${sanitizeUser(user)}`;
  }
  const gitName = await runGit(entry.repoRoot, ['config', 'user.name'], runner);
  if (gitName.exitCode === 0 && gitName.stdout.trim()) {
    return `user/${sanitizeUser(gitName.stdout.trim())}`;
  }
  return 'user/user';
}

function sanitizeUser(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '');
  return cleaned || 'user';
}

async function resolveBaseRef(
  entry: Pick<WikiEntry, 'repoRoot' | 'source'>,
  baseBranch: string,
  runner: CommandRunner,
): Promise<string | undefined> {
  const candidates = entry.source.remoteUrl
    ? [`refs/remotes/origin/${baseBranch}`, `refs/heads/${baseBranch}`]
    : [`refs/heads/${baseBranch}`, 'refs/heads/main', 'refs/heads/master'];
  for (const ref of candidates) {
    if (await gitRevParse(entry.repoRoot, ref, runner)) return ref;
  }
  return undefined;
}

async function inspectPersonalDraftBranch(
  entry: WikiEntry,
  branch: string,
  baseRef: string | undefined,
  runner: CommandRunner,
): Promise<DraftBranchInfo> {
  const hasGit = await pathExists(path.join(entry.repoRoot, '.git'));
  if (!hasGit) {
    return { branch, ahead: 0, behind: 0, changedSlugs: [], outOfDate: false };
  }
  const branchRef = (await gitRevParse(entry.repoRoot, `refs/heads/${branch}`, runner))
    ? `refs/heads/${branch}`
    : (await gitRevParse(entry.repoRoot, `refs/remotes/origin/${branch}`, runner))
      ? `refs/remotes/origin/${branch}`
      : 'HEAD';
  const baseSha = await gitRevParse(entry.repoRoot, branchRef, runner);
  const ahead = baseRef && baseSha ? await countCommits(entry.repoRoot, baseRef, branchRef, runner) : 0;
  const behind = baseRef && baseSha ? await countCommits(entry.repoRoot, branchRef, baseRef, runner) : 0;

  const committedSlugs = baseRef && baseSha ? await listChangedSlugsBetween(entry, baseRef, branchRef, runner) : [];
  const dirtySlugs = await listDirtySlugs(entry, runner);
  const changedSlugs = Array.from(new Set([...committedSlugs, ...dirtySlugs])).sort();

  const outOfDate = behind > 0 && changedSlugs.length > 0;
  return {
    branch,
    ahead,
    behind,
    ...(baseSha ? { baseSha } : {}),
    changedSlugs,
    outOfDate,
  };
}

async function listChangedFilesBetween(
  repoRoot: string,
  baseRef: string,
  headRef: string,
  runner: CommandRunner,
): Promise<string[]> {
  const res = await runGit(repoRoot, ['diff', '--name-only', `${baseRef}...${headRef}`], runner);
  if (res.exitCode !== 0 || !res.stdout.trim()) return [];
  return res.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

async function listChangedSlugsBetween(
  entry: Pick<WikiEntry, 'repoRoot' | 'subPath'>,
  baseRef: string,
  headRef: string,
  runner: CommandRunner,
): Promise<string[]> {
  const files = await listChangedFilesBetween(entry.repoRoot, baseRef, headRef, runner);
  return extractSlugsFromPaths(files, entry.subPath);
}

async function listDirtySlugs(
  entry: Pick<WikiEntry, 'repoRoot' | 'subPath'>,
  runner: CommandRunner,
): Promise<string[]> {
  const res = await runGit(entry.repoRoot, ['status', '--porcelain', '-uall'], runner);
  if (res.exitCode !== 0 || !res.stdout.trim()) return [];
  const files = res.stdout
    .split(/\r?\n/)
    .filter((l) => l.length >= 4)
    .map((l) => l.slice(3).trim().replace(/^"|"$/g, ''));
  return extractSlugsFromPaths(files, entry.subPath);
}

function extractSlugsFromPaths(files: string[], subPath: string): string[] {
  const prefix = subPath === '.' ? '' : `${subPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')}/`;
  const slugs = new Set<string>();
  for (const raw of files) {
    const norm = raw.replace(/\\/g, '/').replace(/^\/+/, '');
    if (prefix && !norm.startsWith(prefix)) continue;
    const rel = prefix ? norm.slice(prefix.length) : norm;
    const indexMatch = /^(?:(.+)\/)?(?:index|readme)\.mdx?$/i.exec(rel);
    if (indexMatch) {
      slugs.add(indexMatch[1] ?? '');
      continue;
    }
    const metaMatch = /^(.+)\/\.meta\/records\/[^/]+\.md$/.exec(rel);
    if (metaMatch?.[1]) {
      slugs.add(metaMatch[1]);
    }
  }
  return [...slugs].filter((s) => s.length > 0).sort();
}

async function listBranchesWithPrefix(repoRoot: string, prefix: string, runner: CommandRunner): Promise<string[]> {
  const res = await runGit(
    repoRoot,
    ['for-each-ref', '--format=%(refname:short)', 'refs/heads', 'refs/remotes/origin'],
    runner,
  );
  if (res.exitCode !== 0 || !res.stdout.trim()) return [];
  const found = new Set<string>();
  for (const line of res.stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const short = trimmed.startsWith('origin/') ? trimmed.slice('origin/'.length) : trimmed;
    if (short.startsWith(prefix)) found.add(short);
  }
  return [...found].sort();
}

function computeDraftOverlaps(personal: DraftBranchInfo, learning: LearningPrInfo[]): OverlapInfo[] {
  const map = new Map<string, { branches: Set<string>; prNumbers: Set<number> }>();
  const record = (slug: string, branch: string, prNumber?: number) => {
    let entry = map.get(slug);
    if (!entry) {
      entry = { branches: new Set(), prNumbers: new Set() };
      map.set(slug, entry);
    }
    entry.branches.add(branch);
    if (prNumber !== undefined) entry.prNumbers.add(prNumber);
  };

  for (const slug of personal.changedSlugs) record(slug, personal.branch);
  for (const pr of learning) {
    for (const slug of pr.changedSlugs) record(slug, pr.branch, pr.prNumber);
  }

  const overlaps: OverlapInfo[] = [];
  for (const [slug, info] of [...map.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (info.branches.size > 1) {
      overlaps.push({
        slug,
        branches: [...info.branches].sort(),
        prNumbers: [...info.prNumbers].sort((a, b) => a - b),
      });
    }
  }
  return overlaps;
}

function appendCommitTrailers(subject: string, source?: 'local' | 'remote', sessionId?: string): string {
  const trailers: string[] = [];
  if (source) trailers.push(`Diffwiki-Source: ${source}`);
  if (sessionId?.trim()) trailers.push(`Diffwiki-Session: ${sessionId.trim()}`);
  if (trailers.length === 0) return subject;
  return `${subject}\n\n${trailers.join('\n')}`;
}

async function pushFastForwardWithRetry(
  workRepoRoot: string,
  branch: string,
  runner: CommandRunner,
): Promise<{ headSha: string; mergedRemote: boolean }> {
  let mergedRemote = false;
  for (let attempt = 1; attempt <= MAX_FF_PUSH_RETRIES; attempt++) {
    // Explicitly NEVER use --force or --force-with-lease on learning/** branches!
    const pushRes = await runGit(workRepoRoot, ['push', '-u', 'origin', `HEAD:refs/heads/${branch}`], runner);
    if (pushRes.exitCode === 0) {
      const headSha = (await gitRevParse(workRepoRoot, 'HEAD', runner)) ?? '';
      return { headSha, mergedRemote };
    }
    const output = (pushRes.stderr || pushRes.stdout).trim();
    const isNonFastForward = /non-fast-forward|fetch first|rejected/i.test(output);
    if (!isNonFastForward || attempt === MAX_FF_PUSH_RETRIES) {
      throw new DiffwikiError(`fast-forward push to "${branch}" failed: ${output}`);
    }
    await runGitChecked(workRepoRoot, ['fetch', '--prune', 'origin'], runner);
    const mergeRes = await runGit(workRepoRoot, ['merge', '--no-edit', `refs/remotes/origin/${branch}`], runner);
    if (mergeRes.exitCode !== 0) {
      await runGit(workRepoRoot, ['merge', '--abort'], runner);
      throw new DiffwikiError(
        `push race merge conflict on "${branch}" (human edits preserved on remote): ${(mergeRes.stderr || mergeRes.stdout).trim()}`,
      );
    }
    mergedRemote = true;
  }
  throw new DiffwikiError(`fast-forward push to "${branch}" exhausted retries`);
}

async function ensureLearningChangeRequest(args: {
  forge: ForgeAdapter;
  branch: string;
  baseBranch: string;
  topic: string;
  wikiSlug: string;
  title?: string;
  body?: string;
}): Promise<{ number: number; url: string; created: boolean }> {
  const existing = await args.forge.findOpenChangeRequest({
    headBranch: args.branch,
    baseBranch: args.baseBranch,
  });
  if (existing) {
    if (args.title !== undefined || args.body !== undefined) {
      await args.forge.updateChangeRequest({ number: existing.number, title: args.title, body: args.body });
    }
    return { number: existing.number, url: existing.url, created: false };
  }
  const created = await args.forge.createChangeRequest({
    headBranch: args.branch,
    baseBranch: args.baseBranch,
    title: args.title ?? `learning(${args.topic}): update ${args.wikiSlug} knowledge`,
    body:
      args.body ??
      `Rolling topic learning PR for \`${args.topic}\` on branch \`${args.branch}\`.\n\nReview articles and colocated \`.meta/records/\` provenance before merging into \`${args.baseBranch}\`.`,
  });
  return { number: created.number, url: created.url, created: true };
}

async function countCommits(
  repoRoot: string,
  baseRef: string,
  headRef: string,
  runner: CommandRunner,
): Promise<number> {
  const res = await runGit(repoRoot, ['rev-list', '--count', `${baseRef}..${headRef}`], runner);
  return res.exitCode === 0 ? Number.parseInt(res.stdout.trim(), 10) || 0 : 0;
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

async function runGit(cwd: string, args: string[], runner: CommandRunner) {
  return runner('git', args, { cwd });
}

async function runGitChecked(cwd: string, args: string[], runner: CommandRunner) {
  const res = await runGit(cwd, args, runner);
  if (res.exitCode !== 0) {
    throw new DiffwikiError(`git ${args.join(' ')} failed: ${(res.stderr || res.stdout).trim()}`);
  }
  return res;
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

export { ArticleNotFoundError };
