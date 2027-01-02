import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readConfig, writeConfig } from './config';
import {
  DiffwikiError,
  SyncConflictError,
  SyncNotLinkedError,
  SyncRemoteExistsError,
  WikiNotFoundError,
} from './errors';
import {
  defaultCommandRunner,
  normalizeGitRemoteUrl,
  resolveForge,
  tryResolveForge,
  type CommandOutput,
  type CommandRunner,
  type ForgeAdapter,
  type ForgeChangeRequest,
  type ForgeKind,
} from './forge';
import { parseArticle } from './frontmatter';
import { defaultRemoteBranch, GitCommandError, pullFastForward } from '@diffwiki/tsutils/server/gitx';
import { createLibLogger } from '@diffwiki/tsutils/logx';
import { defineService, type BaseServiceDeps } from '@diffwiki/tsutils/service';
import { listDrafts } from './learning-pr';
import { registerWiki } from './store';
import type { LearningPrInfo, OverlapInfo, WikiEntry } from './types';
import { UserService, type UserServiceApi } from './user';
import { assertWikiWritable, checkWikiWritable, findWiki, listWikis, resolveDefaultWiki } from './wikis';

// types -----------------------------------------------------------------------

export type RebasePreference = 'remote' | 'local' | 'manual';

export interface LinkOptions {
  repo: string;
  user?: string;
  force?: boolean;
  forge?: ForgeAdapter;
  runner?: CommandRunner;
}

export interface LinkResult {
  wiki: string;
  repoRoot: string;
  remoteUrl: string;
  forge: ForgeKind;
  branch: string;
  writable: boolean;
  movedLocalWork: boolean;
}

export interface PullOptions {
  prefer?: RebasePreference;
  autostash?: boolean;
  continueRebase?: boolean;
  abortRebase?: boolean;
  runner?: CommandRunner;
}

export interface PullResult {
  wiki: string;
  branch: string;
  baseRef: string;
  readOnly: boolean;
  rebased: boolean;
  updated: boolean;
  conflicts: string[];
}

export interface PushOptions {
  /** Open or update a bulk PR from `user/<username>` -> `main` (default: false; syncs branch only). */
  openPr?: boolean;
  includeDrafts?: boolean;
  merge?: boolean;
  prefer?: RebasePreference;
  message?: string;
  title?: string;
  body?: string;
  forge?: ForgeAdapter;
  runner?: CommandRunner;
}

export interface PushResult {
  wiki: string;
  branch: string;
  forge: ForgeKind;
  committed: boolean;
  pushed: boolean;
  excludedDrafts: string[];
  prCreated: boolean;
  prUrl?: string;
  prNumber?: number;
  merged: boolean;
  conflicts: string[];
}

export interface SyncOptions {
  /** Open or update a bulk PR from `user/<username>` -> `main` (default: false; syncs branch only). */
  openPr?: boolean;
  prefer?: RebasePreference;
  autostash?: boolean;
  includeDrafts?: boolean;
  merge?: boolean;
  message?: string;
  title?: string;
  body?: string;
  forge?: ForgeAdapter;
  runner?: CommandRunner;
}

export interface SyncResult {
  wiki: string;
  pull: PullResult;
  push?: PushResult;
  skippedPushReason?: 'read-only' | 'no-changes';
}

export interface SyncStatusOptions {
  fetch?: boolean;
  forge?: ForgeAdapter;
  runner?: CommandRunner;
}

export interface SyncStatusResult {
  wiki: string;
  repoRoot: string;
  linked: boolean;
  writable: boolean;
  remoteUrl?: string;
  forge?: ForgeKind;
  branch?: string;
  baseBranch?: string;
  ahead: number;
  behind: number;
  dirtyFiles: string[];
  draftFiles: string[];
  rebaseInProgress: boolean;
  conflicts: string[];
  openPr?: { number: number; url: string; conflictFree: boolean };
  learningPrs?: LearningPrInfo[];
  overlaps?: OverlapInfo[];
}

export interface BatchSkip {
  wiki: string;
  reason: 'local-only' | 'read-only' | 'no-changes';
}

export interface BatchError {
  wiki: string;
  error: string;
}

export interface BatchPullResult {
  pulled: PullResult[];
  skipped: BatchSkip[];
  errors: BatchError[];
}

export interface BatchPushResult {
  pushed: PushResult[];
  skipped: BatchSkip[];
  errors: BatchError[];
}

export interface BatchSyncResult {
  pulled: PullResult[];
  pushed: PushResult[];
  skipped: BatchSkip[];
  errors: BatchError[];
}

export interface SyncServiceDeps extends BaseServiceDeps {
  readonly user: UserServiceApi;
  readonly runner: CommandRunner;
  readonly forge?: ForgeAdapter;
}

export interface SyncServiceApi {
  link(wiki: string | undefined, opts: LinkOptions): Promise<LinkResult>;
  pull(wiki: string, opts?: PullOptions): Promise<PullResult>;
  pullAll(opts?: PullOptions): Promise<BatchPullResult>;
  push(wiki: string, opts?: PushOptions): Promise<PushResult>;
  pushAll(opts?: PushOptions): Promise<BatchPushResult>;
  sync(wiki: string, opts?: SyncOptions): Promise<SyncResult>;
  syncAll(opts?: SyncOptions): Promise<BatchSyncResult>;
  status(wiki: string, opts?: SyncStatusOptions): Promise<SyncStatusResult>;
  statusAll(opts?: SyncStatusOptions): Promise<SyncStatusResult[]>;
}

// api -------------------------------------------------------------------------

const log = createLibLogger('diffwiki', 'sync');

export const SYNC_GITIGNORE_ENTRIES = [
  '**/.meta/attachments/',
  '**/.meta/local/',
  '/meta/',
  '/qmd/',
  '/stripped/',
  '/plugins/',
  '/logs/',
  '/ui.json',
  '/dist/',
  '/dist-site/',
  '/build/',
  '/.output/',
  '/.tanstack/',
  '/.vite/',
] as const;

export async function linkWiki(slug: string | undefined, opts: LinkOptions): Promise<LinkResult> {
  const entry = await resolveDefaultWiki(slug);
  const runner = opts.runner ?? defaultCommandRunner;
  const forge = opts.forge ?? resolveForge(opts.repo, runner);
  const remoteUrl = forge.remoteUrl;
  const repoRoot = entry.repoRoot;
  await fs.mkdir(repoRoot, { recursive: true });

  const hasGitDir = await pathExists(path.join(repoRoot, '.git'));
  if (hasGitDir) {
    const existingOrigin = await getOriginUrl(repoRoot, runner);
    if (existingOrigin && normalizeGitRemoteUrl(existingOrigin) !== normalizeGitRemoteUrl(remoteUrl) && !opts.force) {
      throw new SyncRemoteExistsError(existingOrigin, remoteUrl);
    }
  } else {
    await initGitRepo(repoRoot, runner);
  }

  const existingOrigin = await getOriginUrl(repoRoot, runner);
  if (existingOrigin) {
    await runGitChecked(repoRoot, ['remote', 'set-url', 'origin', remoteUrl], runner);
  } else {
    await runGitChecked(repoRoot, ['remote', 'add', 'origin', remoteUrl], runner);
  }

  const config = await readConfig();
  const username = await resolveSyncUsername(repoRoot, opts.user, config.syncUser, forge, runner);
  const branch = `user/${username}`;
  await ensureGitIdentity(repoRoot, username, runner);
  await writeSyncGitignoreFile(repoRoot);

  await runGitChecked(repoRoot, ['fetch', '--prune', 'origin'], runner);
  const baseBranch = (await resolveBaseBranch(repoRoot, entry.source.defaultBranch, runner)) ?? 'main';
  const originBaseRef = `refs/remotes/origin/${baseBranch}`;
  if (!(await refExists(repoRoot, originBaseRef, runner))) {
    await seedEmptyRemoteBranch(repoRoot, baseBranch, runner);
  }

  const originBaseSha = await revParse(repoRoot, originBaseRef, runner);
  const headExists = await refExists(repoRoot, 'HEAD', runner);
  const headIsDescendant =
    headExists &&
    (await runGit(repoRoot, ['merge-base', '--is-ancestor', originBaseRef, 'HEAD'], runner)).exitCode === 0;

  let movedLocalWork = false;
  if (headIsDescendant) {
    await untrackIgnoredPaths(repoRoot, runner);
    const headSha = await revParse(repoRoot, 'HEAD', runner);
    const dirty = (await runGit(repoRoot, ['status', '--porcelain'], runner)).stdout.trim().length > 0;
    movedLocalWork = headSha !== originBaseSha || dirty;
    await runGitChecked(repoRoot, ['checkout', '-B', branch], runner);
    await runGitChecked(repoRoot, ['update-ref', `refs/heads/${baseBranch}`, originBaseSha], runner);
  } else {
    const snapshotDir = await fs.mkdtemp(path.join(os.tmpdir(), 'diffwiki-link-snapshot-'));
    try {
      const copied = await copyNonIgnoredFiles(repoRoot, snapshotDir);
      movedLocalWork = copied > 0;
      await clearNonIgnoredFiles(repoRoot);
      await runGitChecked(repoRoot, ['read-tree', '--empty'], runner);
      await runGitChecked(repoRoot, ['update-ref', `refs/heads/${baseBranch}`, originBaseSha], runner);
      await runGitChecked(repoRoot, ['update-ref', `refs/heads/${branch}`, originBaseSha], runner);
      await runGitChecked(repoRoot, ['symbolic-ref', 'HEAD', `refs/heads/${branch}`], runner);
      await runGitChecked(repoRoot, ['reset', '--hard', originBaseSha], runner);
      if (copied > 0) {
        await copyDirectoryContents(snapshotDir, repoRoot);
      }
      await ensureSyncGitignore(repoRoot, runner);
    } finally {
      await fs.rm(snapshotDir, { recursive: true, force: true });
    }
  }

  const nextSource = {
    kind: 'remote' as const,
    remoteUrl,
    forge: forge.kind,
    defaultBranch: baseBranch,
  };
  const writable = await checkWikiWritable(nextSource, { forge, runner });
  await registerWiki({
    ...entry,
    source: nextSource,
    writable,
    writableCheckedAt: new Date().toISOString(),
  });

  const latestConfig = await readConfig();
  await writeConfig({
    ...latestConfig,
    syncUser: username,
  });

  log.debug(`linked wiki "${entry.slug}" to ${remoteUrl} on branch ${branch} (writable=${writable})`);
  return {
    wiki: entry.slug,
    repoRoot,
    remoteUrl,
    forge: forge.kind,
    branch,
    writable,
    movedLocalWork,
  };
}

export async function pullWiki(slug: string, opts?: PullOptions): Promise<PullResult> {
  const entry = await requireWiki(slug);
  const runner = opts?.runner ?? defaultCommandRunner;
  const repoRoot = entry.repoRoot;
  await assertLinkedRepo(repoRoot, entry.slug, runner);

  if (!entry.writable) {
    let pulled: { branch: string; updated: boolean };
    try {
      pulled = await pullFastForward(repoRoot, runner);
    } catch (err) {
      if (err instanceof GitCommandError) throw new DiffwikiError(err.message);
      throw err;
    }
    log.debug(
      `fast-forward pulled read-only wiki "${entry.slug}" (branch=${pulled.branch}, updated=${pulled.updated})`,
    );
    return {
      wiki: entry.slug,
      branch: pulled.branch,
      baseRef: `origin/${pulled.branch}`,
      readOnly: true,
      rebased: false,
      updated: pulled.updated,
      conflicts: [],
    };
  }

  const prefer = opts?.prefer ?? 'remote';
  const branch = await resolveActiveUserBranch(repoRoot, runner);
  const baseBranch = (await resolveBaseBranch(repoRoot, entry.source.defaultBranch, runner)) ?? 'main';
  const originBaseRef = `refs/remotes/origin/${baseBranch}`;
  const baseRef = `origin/${baseBranch}`;

  if (opts?.abortRebase) {
    if (await isRebaseInProgress(repoRoot)) {
      await runGitChecked(repoRoot, ['rebase', '--abort'], runner);
    }
    await popAutostash(repoRoot, runner, 'local');
    return { wiki: entry.slug, branch, baseRef, readOnly: false, rebased: false, updated: false, conflicts: [] };
  }

  if (opts?.continueRebase) {
    if (await isRebaseInProgress(repoRoot)) {
      const cont = await runGit(repoRoot, ['-c', 'core.editor=true', 'rebase', '--continue'], runner, {
        GIT_EDITOR: 'true',
      });
      if (cont.exitCode !== 0 || (await isRebaseInProgress(repoRoot))) {
        const conflicts = await listUnmergedFiles(repoRoot, runner);
        throw new SyncConflictError(conflicts);
      }
    }
    await popAutostash(repoRoot, runner, prefer);
    await ensureSyncGitignore(repoRoot, runner);
    await syncLocalBaseRef(repoRoot, baseBranch, runner);
    return { wiki: entry.slug, branch, baseRef, readOnly: false, rebased: true, updated: true, conflicts: [] };
  }

  if (await isRebaseInProgress(repoRoot)) {
    const conflicts = await listUnmergedFiles(repoRoot, runner);
    throw new SyncConflictError(conflicts);
  }

  const beforeSha = (await refExists(repoRoot, 'HEAD', runner)) ? await revParse(repoRoot, 'HEAD', runner) : '';
  await ensureOnBranch(repoRoot, branch, runner);
  await ensureSyncGitignore(repoRoot, runner);

  const autostash = opts?.autostash ?? true;
  if (autostash) {
    await pushAutostashIfNeeded(repoRoot, runner);
  }

  await runGitChecked(repoRoot, ['fetch', '--prune', 'origin'], runner);
  if (!(await refExists(repoRoot, originBaseRef, runner))) {
    await popAutostash(repoRoot, runner, prefer);
    return { wiki: entry.slug, branch, baseRef, readOnly: false, rebased: false, updated: false, conflicts: [] };
  }
  await syncLocalBaseRef(repoRoot, baseBranch, runner);

  const rebaseRes = await runRebase(repoRoot, originBaseRef, prefer, runner);
  if (rebaseRes.exitCode !== 0) {
    const conflicts = await listUnmergedFiles(repoRoot, runner);
    throw new SyncConflictError(conflicts);
  }

  await popAutostash(repoRoot, runner, prefer);
  await ensureSyncGitignore(repoRoot, runner);
  const afterSha = (await refExists(repoRoot, 'HEAD', runner)) ? await revParse(repoRoot, 'HEAD', runner) : '';
  const updated = beforeSha !== afterSha;
  log.debug(`pulled writable wiki "${entry.slug}" on ${branch} onto ${baseRef} (updated=${updated})`);
  return { wiki: entry.slug, branch, baseRef, readOnly: false, rebased: true, updated, conflicts: [] };
}

export async function pushWiki(slug: string, opts?: PushOptions): Promise<PushResult> {
  const entry = await requireWiki(slug);
  assertWikiWritable(entry, 'push');

  const shouldOpenPr = Boolean(opts?.openPr || opts?.merge);
  const runner = opts?.runner ?? defaultCommandRunner;
  const repoRoot = entry.repoRoot;
  const originUrl = await assertLinkedRepo(repoRoot, entry.slug, runner);
  const forge = shouldOpenPr
    ? (opts?.forge ?? resolveForge(originUrl, runner))
    : (opts?.forge ?? tryResolveForge(originUrl, runner));
  if (shouldOpenPr && forge) {
    await forge.ensureAvailable();
  }

  const prefer = opts?.prefer ?? 'remote';
  const branch = await resolveActiveUserBranch(repoRoot, runner);
  const username = branch.replace(/^user\//, '');
  const baseBranch = (await resolveBaseBranch(repoRoot, entry.source.defaultBranch, runner)) ?? 'main';
  const originBaseRef = `refs/remotes/origin/${baseBranch}`;

  if (await isRebaseInProgress(repoRoot)) {
    throw new SyncConflictError(await listUnmergedFiles(repoRoot, runner));
  }

  await preparePushRepo(repoRoot, branch, username, baseBranch, originBaseRef, runner);
  // Personal branch sync pushes all drafts on user/<username>; PR mode keeps includeDrafts filtering.
  const effectiveIncludeDrafts = shouldOpenPr ? (opts?.includeDrafts ?? false) : true;
  const { committed, excludedDrafts } = await stageAndCommitPushChanges(
    entry,
    originBaseRef,
    { ...opts, includeDrafts: effectiveIncludeDrafts },
    runner,
  );

  const isAncestor =
    (await runGit(repoRoot, ['merge-base', '--is-ancestor', originBaseRef, 'HEAD'], runner)).exitCode === 0;
  if (!isAncestor) {
    await rebaseWithAutostash(repoRoot, originBaseRef, prefer, runner);
  }

  const aheadCount = await countAheadCommits(repoRoot, originBaseRef, 'HEAD', runner);
  let pushed = await pushBranchIfAhead(repoRoot, branch, aheadCount, runner);

  let openPr: ForgeChangeRequest | null = null;
  let prCreated = false;
  let merged = false;

  if (shouldOpenPr && forge) {
    const prOutcome = await syncPushChangeRequest({
      forge,
      entry,
      repoRoot,
      branch,
      baseBranch,
      originBaseRef,
      username,
      aheadCount,
      pushed,
      prefer,
      opts,
      runner,
    });
    pushed = prOutcome.pushed;
    openPr = prOutcome.openPr;
    prCreated = prOutcome.prCreated;
    merged = prOutcome.merged;
  }

  log.debug(
    `pushed wiki "${entry.slug}" on ${branch} (committed=${committed}, pushed=${pushed}, openPr=${shouldOpenPr}, prCreated=${prCreated}, merged=${merged})`,
  );
  return {
    wiki: entry.slug,
    branch,
    forge: forge?.kind ?? entry.source.forge ?? 'github',
    committed,
    pushed,
    excludedDrafts,
    prCreated,
    ...(openPr ? { prUrl: openPr.url, prNumber: openPr.number } : {}),
    merged,
    conflicts: [],
  };
}

export async function syncWiki(slug: string, opts?: SyncOptions): Promise<SyncResult> {
  const entry = await requireWiki(slug);
  const pull = await pullWiki(entry.slug, {
    prefer: opts?.prefer,
    autostash: opts?.autostash,
    runner: opts?.runner,
  });
  if (!entry.writable) {
    log.debug(`skipping push for read-only wiki "${entry.slug}" during sync`);
    return { wiki: entry.slug, pull, skippedPushReason: 'read-only' };
  }
  const push = await pushWiki(entry.slug, {
    openPr: opts?.openPr,
    includeDrafts: opts?.includeDrafts,
    merge: opts?.merge,
    prefer: opts?.prefer,
    message: opts?.message,
    title: opts?.title,
    body: opts?.body,
    forge: opts?.forge,
    runner: opts?.runner,
  });
  return { wiki: entry.slug, pull, push };
}

export async function wikiSyncStatus(slug: string, opts?: SyncStatusOptions): Promise<SyncStatusResult> {
  const entry = await requireWiki(slug);
  return computeWikiSyncStatus(entry, opts);
}

/** Pull every remembered remote wiki; skip local-only wikis cleanly. */
export async function pullAllWikis(opts?: PullOptions): Promise<BatchPullResult> {
  const wikis = await listWikis();
  const pulled: PullResult[] = [];
  const skipped: BatchSkip[] = [];
  const errors: BatchError[] = [];

  for (const entry of wikis) {
    if (!entry.source.remoteUrl) {
      log.debug(`batch pull skipping local-only wiki "${entry.slug}"`);
      skipped.push({ wiki: entry.slug, reason: 'local-only' });
      continue;
    }
    try {
      pulled.push(await pullWiki(entry.slug, opts));
    } catch (err) {
      log.debug(`batch pull failed for wiki "${entry.slug}": ${String(err)}`);
      errors.push({ wiki: entry.slug, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { pulled, skipped, errors };
}

/** Push writable remote wikis with local changes; skip read-only and local-only cleanly. */
export async function pushAllWikis(opts?: PushOptions): Promise<BatchPushResult> {
  const wikis = await listWikis();
  const runner = opts?.runner ?? defaultCommandRunner;
  const pushed: PushResult[] = [];
  const skipped: BatchSkip[] = [];
  const errors: BatchError[] = [];

  for (const entry of wikis) {
    if (!entry.source.remoteUrl) {
      log.debug(`batch push skipping local-only wiki "${entry.slug}"`);
      skipped.push({ wiki: entry.slug, reason: 'local-only' });
      continue;
    }
    if (!entry.writable) {
      log.debug(`batch push skipping read-only wiki "${entry.slug}"`);
      skipped.push({ wiki: entry.slug, reason: 'read-only' });
      continue;
    }
    try {
      const includeDrafts = opts?.openPr || opts?.merge ? (opts?.includeDrafts ?? false) : true;
      const hasWork = opts?.merge || (await hasLocalPushableWork(entry, includeDrafts, runner));
      if (!hasWork) {
        log.debug(`batch push skipping clean wiki "${entry.slug}"`);
        skipped.push({ wiki: entry.slug, reason: 'no-changes' });
        continue;
      }
      pushed.push(await pushWiki(entry.slug, opts));
    } catch (err) {
      log.debug(`batch push failed for wiki "${entry.slug}": ${String(err)}`);
      errors.push({ wiki: entry.slug, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { pushed, skipped, errors };
}

/** Pull all remote wikis, then push writable remote wikis with local changes. */
export async function syncAllWikis(opts?: SyncOptions): Promise<BatchSyncResult> {
  const wikis = await listWikis();
  const runner = opts?.runner ?? defaultCommandRunner;
  const pulled: PullResult[] = [];
  const pushed: PushResult[] = [];
  const skipped: BatchSkip[] = [];
  const errors: BatchError[] = [];

  for (const entry of wikis) {
    if (!entry.source.remoteUrl) {
      log.debug(`batch sync skipping local-only wiki "${entry.slug}"`);
      skipped.push({ wiki: entry.slug, reason: 'local-only' });
      continue;
    }
    try {
      pulled.push(
        await pullWiki(entry.slug, {
          prefer: opts?.prefer,
          autostash: opts?.autostash,
          runner,
        }),
      );
    } catch (err) {
      log.debug(`batch sync pull failed for wiki "${entry.slug}": ${String(err)}`);
      errors.push({ wiki: entry.slug, error: err instanceof Error ? err.message : String(err) });
      continue;
    }

    if (!entry.writable) {
      log.debug(`batch sync skipping push for read-only wiki "${entry.slug}"`);
      skipped.push({ wiki: entry.slug, reason: 'read-only' });
      continue;
    }

    try {
      const includeDrafts = opts?.openPr || opts?.merge ? (opts?.includeDrafts ?? false) : true;
      const hasWork = opts?.merge || (await hasLocalPushableWork(entry, includeDrafts, runner));
      if (!hasWork) {
        log.debug(`batch sync skipping push for clean wiki "${entry.slug}"`);
        skipped.push({ wiki: entry.slug, reason: 'no-changes' });
        continue;
      }
      pushed.push(
        await pushWiki(entry.slug, {
          openPr: opts?.openPr,
          includeDrafts: opts?.includeDrafts,
          merge: opts?.merge,
          prefer: opts?.prefer,
          message: opts?.message,
          title: opts?.title,
          body: opts?.body,
          forge: opts?.forge,
          runner,
        }),
      );
    } catch (err) {
      log.debug(`batch sync push failed for wiki "${entry.slug}": ${String(err)}`);
      errors.push({ wiki: entry.slug, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { pulled, pushed, skipped, errors };
}

export async function allWikisSyncStatus(opts?: SyncStatusOptions): Promise<SyncStatusResult[]> {
  const wikis = await listWikis();
  const out: SyncStatusResult[] = [];
  for (const entry of wikis) {
    out.push(await computeWikiSyncStatus(entry, opts));
  }
  return out;
}

export const SyncService = defineService<SyncServiceDeps, SyncServiceApi>({
  name: 'sync',
  defaults: () => ({
    user: UserService.default,
    runner: defaultCommandRunner,
  }),
  create: ({ deps, logger }) => ({
    async link(wiki, opts) {
      const res = await linkWiki(wiki, { runner: deps.runner, forge: deps.forge, ...opts });
      logger.debug('sync.linked', { wiki: res.wiki, branch: res.branch });
      return res;
    },

    async pull(wiki, opts) {
      const res = await pullWiki(wiki, { runner: deps.runner, ...opts });
      logger.debug('sync.pulled', { wiki: res.wiki, branch: res.branch, rebased: res.rebased });
      return res;
    },

    pullAll: (opts) => pullAllWikis({ runner: deps.runner, ...opts }),

    async push(wiki, opts) {
      const res = await pushWiki(wiki, { runner: deps.runner, forge: deps.forge, ...opts });
      logger.debug('sync.pushed', { wiki: res.wiki, branch: res.branch, pushed: res.pushed, prNumber: res.prNumber });
      return res;
    },

    pushAll: (opts) => pushAllWikis({ runner: deps.runner, forge: deps.forge, ...opts }),

    async sync(wiki, opts) {
      const res = await syncWiki(wiki, { runner: deps.runner, forge: deps.forge, ...opts });
      logger.debug('sync.completed', { wiki: res.wiki, skippedPushReason: res.skippedPushReason });
      return res;
    },

    syncAll: (opts) => syncAllWikis({ runner: deps.runner, forge: deps.forge, ...opts }),
    status: (wiki, opts) => wikiSyncStatus(wiki, { runner: deps.runner, forge: deps.forge, ...opts }),
    statusAll: (opts) => allWikisSyncStatus({ runner: deps.runner, forge: deps.forge, ...opts }),
  }),
});

// helpers ---------------------------------------------------------------------

function stripIgnoreAffixes(entry: string): string {
  return entry.replace(/^\//, '').replace(/\/$/, '');
}

const LEGACY_BLANKET_META_IGNORES = new Set(['.meta/', '**/.meta/', '/.meta/', '.meta']);
const IGNORED_TOP_NAMES = new Set(SYNC_GITIGNORE_ENTRIES.filter((e) => !e.startsWith('**/')).map(stripIgnoreAffixes));
const CANONICAL_IGNORE_BY_NAME = new Map(SYNC_GITIGNORE_ENTRIES.map((e) => [stripIgnoreAffixes(e), e]));

async function requireWiki(slug: string): Promise<WikiEntry> {
  const entry = await findWiki(slug);
  if (!entry) throw new WikiNotFoundError(slug);
  return entry;
}

async function computeWikiSyncStatus(entry: WikiEntry, opts?: SyncStatusOptions): Promise<SyncStatusResult> {
  const runner = opts?.runner ?? defaultCommandRunner;
  const repoRoot = entry.repoRoot;
  const draftFiles = await collectDraftsUnder(repoRoot, entry.path);

  if (!(await pathExists(path.join(repoRoot, '.git')))) {
    return {
      wiki: entry.slug,
      repoRoot,
      linked: false,
      writable: entry.writable,
      ahead: 0,
      behind: 0,
      dirtyFiles: [],
      draftFiles,
      rebaseInProgress: false,
      conflicts: [],
    };
  }

  const remoteUrl = await getOriginUrl(repoRoot, runner);
  if (!remoteUrl) {
    return {
      wiki: entry.slug,
      repoRoot,
      linked: false,
      writable: entry.writable,
      ahead: 0,
      behind: 0,
      dirtyFiles: [],
      draftFiles,
      rebaseInProgress: false,
      conflicts: [],
    };
  }

  if (opts?.fetch) {
    await runGitChecked(repoRoot, ['fetch', '--prune', 'origin'], runner);
  }

  const baseBranch = (await resolveBaseBranch(repoRoot, entry.source.defaultBranch, runner)) ?? 'main';
  const originBaseRef = `refs/remotes/origin/${baseBranch}`;
  const branch = entry.writable
    ? await resolveActiveUserBranch(repoRoot, runner)
    : ((await currentBranchName(repoRoot, runner)) ?? baseBranch);
  const hasOriginBase = await refExists(repoRoot, originBaseRef, runner);
  const hasHead = await refExists(repoRoot, 'HEAD', runner);
  const ahead = hasOriginBase && hasHead ? await countAheadCommits(repoRoot, originBaseRef, 'HEAD', runner) : 0;
  const behind = hasOriginBase && hasHead ? await countAheadCommits(repoRoot, 'HEAD', originBaseRef, runner) : 0;

  const porcelain = await runGit(repoRoot, ['status', '--porcelain'], runner);
  const dirtyFiles =
    porcelain.exitCode === 0
      ? porcelain.stdout
          .split(/\r?\n/)
          .filter((l) => l.length >= 4)
          .map((l) => l.slice(3).trim())
      : [];

  const rebaseInProgress = await isRebaseInProgress(repoRoot);
  const conflicts = rebaseInProgress ? await listUnmergedFiles(repoRoot, runner) : [];

  let forgeKind: ForgeKind | undefined = entry.source.forge;
  let openPr: { number: number; url: string; conflictFree: boolean } | undefined;
  let learningPrs: LearningPrInfo[] | undefined;
  let overlaps: OverlapInfo[] | undefined;
  if (entry.writable) {
    try {
      const forge = opts?.forge ?? tryResolveForge(remoteUrl, runner);
      if (forge) {
        forgeKind = forge.kind;
        const found = await forge.findOpenChangeRequest({ headBranch: branch, baseBranch });
        if (found) openPr = found;
      }
      const drafts = await listDrafts(entry.slug, { forge: forge ?? undefined, runner }).catch(() => undefined);
      if (drafts) {
        if (drafts.learning.length > 0) learningPrs = drafts.learning;
        if (drafts.overlaps.length > 0) overlaps = drafts.overlaps;
      }
    } catch {
      /* keep status resilient when offline or forge CLI is unauthenticated */
    }
  }

  return {
    wiki: entry.slug,
    repoRoot,
    linked: true,
    writable: entry.writable,
    remoteUrl,
    ...(forgeKind ? { forge: forgeKind } : {}),
    branch,
    baseBranch,
    ahead,
    behind,
    dirtyFiles,
    draftFiles,
    rebaseInProgress,
    conflicts,
    ...(openPr ? { openPr } : {}),
    ...(learningPrs ? { learningPrs } : {}),
    ...(overlaps ? { overlaps } : {}),
  };
}

async function hasLocalPushableWork(entry: WikiEntry, includeDrafts: boolean, runner: CommandRunner): Promise<boolean> {
  const repoRoot = entry.repoRoot;
  const porcelain = await runGit(repoRoot, ['status', '--porcelain'], runner);
  const dirtyLines =
    porcelain.exitCode === 0
      ? porcelain.stdout
          .split(/\r?\n/)
          .filter((l) => l.length >= 4)
          .map((l) => l.slice(3).trim())
      : [];
  if (dirtyLines.length > 0) {
    if (includeDrafts) return true;
    const drafts = new Set(await collectDraftsUnder(repoRoot, entry.path));
    if (dirtyLines.some((file) => !drafts.has(file))) return true;
  }
  const baseBranch = (await resolveBaseBranch(repoRoot, entry.source.defaultBranch, runner)) ?? 'main';
  const originBaseRef = `refs/remotes/origin/${baseBranch}`;
  if (!(await refExists(repoRoot, originBaseRef, runner))) return true;
  if (!(await refExists(repoRoot, 'HEAD', runner))) return false;
  const ahead = await countAheadCommits(repoRoot, originBaseRef, 'HEAD', runner);
  return ahead > 0;
}

function autostashMarkerPath(repoRoot: string): string {
  return path.join(repoRoot, '.git', 'diffwiki-autostash');
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

function sanitizeBranchUser(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '');
  return cleaned.length > 0 ? cleaned : 'user';
}

async function runGit(
  cwd: string,
  args: string[],
  runner: CommandRunner,
  env?: NodeJS.ProcessEnv,
): Promise<CommandOutput> {
  return runner('git', args, { cwd, env });
}

const GIT_PUSH_POST_BUFFER_BYTES = '524288000';

async function pushUserBranch(repoRoot: string, branch: string, runner: CommandRunner): Promise<void> {
  await runGitChecked(
    repoRoot,
    ['-c', `http.postBuffer=${GIT_PUSH_POST_BUFFER_BYTES}`, 'push', '--force-with-lease', 'origin', branch],
    runner,
  );
}

async function runGitChecked(
  cwd: string,
  args: string[],
  runner: CommandRunner,
  env?: NodeJS.ProcessEnv,
): Promise<CommandOutput> {
  const out = await runGit(cwd, args, runner, env);
  if (out.exitCode !== 0) {
    throw new DiffwikiError(`git ${args.join(' ')} failed: ${(out.stderr || out.stdout).trim()}`);
  }
  return out;
}

async function initGitRepo(repoRoot: string, runner: CommandRunner): Promise<void> {
  const res = await runGit(repoRoot, ['init', '-b', 'main'], runner);
  if (res.exitCode !== 0) {
    await runGitChecked(repoRoot, ['init'], runner);
    await runGitChecked(repoRoot, ['symbolic-ref', 'HEAD', 'refs/heads/main'], runner);
  }
}

async function getOriginUrl(repoRoot: string, runner: CommandRunner): Promise<string | undefined> {
  const res = await runGit(repoRoot, ['config', '--get', 'remote.origin.url'], runner);
  if (res.exitCode !== 0) return undefined;
  const trimmed = res.stdout.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

async function assertLinkedRepo(repoRoot: string, slug: string, runner: CommandRunner): Promise<string> {
  if (!(await pathExists(path.join(repoRoot, '.git')))) {
    throw new SyncNotLinkedError(slug);
  }
  const url = await getOriginUrl(repoRoot, runner);
  if (!url) {
    throw new SyncNotLinkedError(slug);
  }
  return url;
}

async function resolveBaseBranch(
  repoRoot: string,
  configured: string | undefined,
  runner: CommandRunner,
): Promise<string | undefined> {
  if (configured && (await refExists(repoRoot, `refs/remotes/origin/${configured}`, runner))) {
    return configured;
  }
  const detected = await defaultRemoteBranch(repoRoot);
  if (detected && (await refExists(repoRoot, `refs/remotes/origin/${detected}`, runner))) {
    return detected;
  }
  if (await refExists(repoRoot, 'refs/remotes/origin/main', runner)) return 'main';
  if (await refExists(repoRoot, 'refs/remotes/origin/master', runner)) return 'master';
  return configured ?? detected;
}

async function currentBranchName(repoRoot: string, runner: CommandRunner): Promise<string | undefined> {
  const cur = await runGit(repoRoot, ['symbolic-ref', '--short', 'HEAD'], runner);
  return cur.exitCode === 0 && cur.stdout.trim() ? cur.stdout.trim() : undefined;
}

async function resolveSyncUsername(
  repoRoot: string,
  explicitUser: string | undefined,
  configuredUser: string | undefined,
  forge: ForgeAdapter,
  runner: CommandRunner,
): Promise<string> {
  if (explicitUser && explicitUser.trim().length > 0) return sanitizeBranchUser(explicitUser);
  if (configuredUser && configuredUser.trim().length > 0) return sanitizeBranchUser(configuredUser);
  const forgeUser = await forge.resolveDefaultUser();
  if (forgeUser && forgeUser.trim().length > 0) return sanitizeBranchUser(forgeUser);
  const gitName = await runGit(repoRoot, ['config', 'user.name'], runner);
  if (gitName.exitCode === 0 && gitName.stdout.trim().length > 0) {
    return sanitizeBranchUser(gitName.stdout.trim());
  }
  try {
    const osName = os.userInfo().username;
    if (osName && osName.trim().length > 0) return sanitizeBranchUser(osName);
  } catch {
    /* ignore os.userInfo errors in restricted containers */
  }
  return 'user';
}

async function resolveActiveUserBranch(repoRoot: string, runner: CommandRunner): Promise<string> {
  const currentName = (await currentBranchName(repoRoot, runner)) ?? '';
  if (currentName.startsWith('user/')) return currentName;
  const config = await readConfig();
  if (config.syncUser && config.syncUser.trim().length > 0) {
    return `user/${sanitizeBranchUser(config.syncUser)}`;
  }
  const gitName = await runGit(repoRoot, ['config', 'user.name'], runner);
  if (gitName.exitCode === 0 && gitName.stdout.trim().length > 0) {
    return `user/${sanitizeBranchUser(gitName.stdout.trim())}`;
  }
  return 'user/user';
}

async function ensureOnBranch(repoRoot: string, branch: string, runner: CommandRunner): Promise<void> {
  const cur = await currentBranchName(repoRoot, runner);
  if (cur === branch) return;
  await runGitChecked(repoRoot, ['checkout', '-B', branch], runner);
}

async function ensureGitIdentity(repoRoot: string, username: string, runner: CommandRunner): Promise<void> {
  const name = await runGit(repoRoot, ['config', 'user.name'], runner);
  if (name.exitCode !== 0 || name.stdout.trim().length === 0) {
    await runGitChecked(repoRoot, ['config', 'user.name', username], runner);
  }
  const email = await runGit(repoRoot, ['config', 'user.email'], runner);
  if (email.exitCode !== 0 || email.stdout.trim().length === 0) {
    await runGitChecked(repoRoot, ['config', 'user.email', `${username}@users.noreply.github.com`], runner);
  }
}

async function writeSyncGitignoreFile(repoRoot: string): Promise<void> {
  const target = path.join(repoRoot, '.gitignore');
  let raw = '';
  try {
    raw = await fs.readFile(target, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
  }
  const seen = new Set<string>();
  let upgraded = false;
  const rewrittenLines: string[] = [];
  for (const line of raw.length ? raw.split(/\r?\n/) : []) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('!')) {
      rewrittenLines.push(line);
      continue;
    }
    if (LEGACY_BLANKET_META_IGNORES.has(trimmed)) {
      upgraded = true;
      continue;
    }
    const bare = stripIgnoreAffixes(trimmed);
    const canonical = CANONICAL_IGNORE_BY_NAME.get(bare);
    if (!canonical) {
      rewrittenLines.push(line);
      continue;
    }
    seen.add(bare);
    if (trimmed !== canonical) {
      upgraded = true;
      rewrittenLines.push(canonical);
    } else {
      rewrittenLines.push(line);
    }
  }

  const missing = SYNC_GITIGNORE_ENTRIES.filter((entry) => !seen.has(stripIgnoreAffixes(entry)));
  if (!upgraded && missing.length === 0 && raw.length > 0) return;

  while (rewrittenLines.length > 0 && rewrittenLines[rewrittenLines.length - 1] === '') {
    rewrittenLines.pop();
  }
  const allLines = [...rewrittenLines, ...missing];
  await fs.writeFile(target, `${allLines.join('\n')}\n`, 'utf8');
}

async function untrackIgnoredPaths(repoRoot: string, runner: CommandRunner): Promise<void> {
  const hasHead = await refExists(repoRoot, 'HEAD', runner);
  if (!hasHead) return;
  const topTargets = [...IGNORED_TOP_NAMES];
  if (topTargets.length > 0) {
    await runGit(repoRoot, ['rm', '-r', '--cached', '--ignore-unmatch', '--', ...topTargets], runner);
  }
  const tracked = await runGit(repoRoot, ['ls-files'], runner);
  if (tracked.exitCode !== 0 || !tracked.stdout.trim()) return;
  const nestedIgnored = tracked.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /(?:^|\/)\.meta\/(?:attachments|local)\//.test(line));
  if (nestedIgnored.length > 0) {
    await runGit(repoRoot, ['rm', '--cached', '--ignore-unmatch', '--', ...nestedIgnored], runner);
  }
}

async function ensureSyncGitignore(repoRoot: string, runner: CommandRunner): Promise<void> {
  await writeSyncGitignoreFile(repoRoot);
  await untrackIgnoredPaths(repoRoot, runner);
}

async function refExists(repoRoot: string, ref: string, runner: CommandRunner): Promise<boolean> {
  const res = await runGit(repoRoot, ['rev-parse', '--verify', '--quiet', ref], runner);
  return res.exitCode === 0 && res.stdout.trim().length > 0;
}

async function revParse(repoRoot: string, ref: string, runner: CommandRunner): Promise<string> {
  const res = await runGitChecked(repoRoot, ['rev-parse', '--verify', ref], runner);
  return res.stdout.trim();
}

async function seedEmptyRemoteBranch(repoRoot: string, baseBranch: string, runner: CommandRunner): Promise<void> {
  await writeSyncGitignoreFile(repoRoot);
  const blobOut = await runGitChecked(repoRoot, ['hash-object', '-w', '.gitignore'], runner);
  const blobSha = blobOut.stdout.trim();

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'diffwiki-seed-idx-'));
  const tempIndex = path.join(tempDir, 'index');
  try {
    await runGitChecked(repoRoot, ['update-index', '--add', '--cacheinfo', `100644,${blobSha},.gitignore`], runner, {
      GIT_INDEX_FILE: tempIndex,
    });
    const treeOut = await runGitChecked(repoRoot, ['write-tree'], runner, { GIT_INDEX_FILE: tempIndex });
    const treeSha = treeOut.stdout.trim();
    const commitOut = await runGitChecked(
      repoRoot,
      ['commit-tree', treeSha, '-m', 'chore: initialize diffwiki repo'],
      runner,
    );
    const commitSha = commitOut.stdout.trim();
    await runGitChecked(repoRoot, ['push', 'origin', `${commitSha}:refs/heads/${baseBranch}`], runner);
    await runGitChecked(repoRoot, ['fetch', '--prune', 'origin'], runner);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

async function copyNonIgnoredFiles(repoRoot: string, destDir: string): Promise<number> {
  const entries = await fs.readdir(repoRoot, { withFileTypes: true });
  let count = 0;
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === '.gitignore' || IGNORED_TOP_NAMES.has(entry.name)) continue;
    const src = path.join(repoRoot, entry.name);
    const dst = path.join(destDir, entry.name);
    await fs.cp(src, dst, { recursive: true });
    count += 1;
  }
  return count;
}

async function clearNonIgnoredFiles(repoRoot: string): Promise<void> {
  const entries = await fs.readdir(repoRoot, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === '.gitignore' || IGNORED_TOP_NAMES.has(entry.name)) continue;
    await fs.rm(path.join(repoRoot, entry.name), { recursive: true, force: true });
  }
}

async function copyDirectoryContents(srcDir: string, destDir: string): Promise<void> {
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    await fs.cp(path.join(srcDir, entry.name), path.join(destDir, entry.name), { recursive: true, force: true });
  }
}

async function isRebaseInProgress(repoRoot: string): Promise<boolean> {
  return (
    (await pathExists(path.join(repoRoot, '.git', 'rebase-merge'))) ||
    (await pathExists(path.join(repoRoot, '.git', 'rebase-apply')))
  );
}

async function listUnmergedFiles(repoRoot: string, runner: CommandRunner): Promise<string[]> {
  const res = await runGit(repoRoot, ['diff', '--name-only', '--diff-filter=U'], runner);
  if (res.exitCode !== 0) return [];
  return res.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .sort();
}

async function syncLocalBaseRef(repoRoot: string, baseBranch: string, runner: CommandRunner): Promise<void> {
  const originBaseRef = `refs/remotes/origin/${baseBranch}`;
  if (!(await refExists(repoRoot, originBaseRef, runner))) return;
  const cur = await currentBranchName(repoRoot, runner);
  if (cur === baseBranch) return;
  const sha = await revParse(repoRoot, originBaseRef, runner);
  await runGitChecked(repoRoot, ['update-ref', `refs/heads/${baseBranch}`, sha], runner);
}

async function runRebase(
  repoRoot: string,
  upstream: string,
  prefer: RebasePreference,
  runner: CommandRunner,
): Promise<CommandOutput> {
  if (prefer === 'remote') {
    return runGit(repoRoot, ['rebase', '-X', 'ours', upstream], runner);
  }
  if (prefer === 'local') {
    return runGit(repoRoot, ['rebase', '-X', 'theirs', upstream], runner);
  }
  return runGit(repoRoot, ['rebase', upstream], runner);
}

async function rebaseWithAutostash(
  repoRoot: string,
  originBaseRef: string,
  prefer: RebasePreference,
  runner: CommandRunner,
): Promise<void> {
  await pushAutostashIfNeeded(repoRoot, runner);
  const res = await runRebase(repoRoot, originBaseRef, prefer, runner);
  if (res.exitCode !== 0) {
    const conflicts = await listUnmergedFiles(repoRoot, runner);
    throw new SyncConflictError(conflicts);
  }
  await popAutostash(repoRoot, runner, prefer);
}

async function pushAutostashIfNeeded(repoRoot: string, runner: CommandRunner): Promise<boolean> {
  const status = await runGit(repoRoot, ['status', '--porcelain'], runner);
  if (status.stdout.trim().length === 0) return false;
  const beforeSha = (await refExists(repoRoot, 'refs/stash', runner))
    ? await revParse(repoRoot, 'refs/stash', runner)
    : '';
  await runGitChecked(repoRoot, ['stash', 'push', '--include-untracked', '-m', 'diffwiki-sync-autostash'], runner);
  const afterSha = (await refExists(repoRoot, 'refs/stash', runner))
    ? await revParse(repoRoot, 'refs/stash', runner)
    : '';
  if (afterSha && afterSha !== beforeSha) {
    await fs.writeFile(autostashMarkerPath(repoRoot), `${afterSha}\n`, 'utf8');
    return true;
  }
  return false;
}

async function popAutostash(repoRoot: string, runner: CommandRunner, prefer: RebasePreference): Promise<void> {
  const marker = autostashMarkerPath(repoRoot);
  if (!(await pathExists(marker))) return;
  const recordedSha = (await fs.readFile(marker, 'utf8')).trim();
  await fs.rm(marker, { force: true });
  if (!recordedSha) return;

  const topSha = (await refExists(repoRoot, 'refs/stash', runner))
    ? await revParse(repoRoot, 'refs/stash', runner)
    : '';
  const targetRef = topSha === recordedSha ? 'stash@{0}' : recordedSha;
  const applyRes = await runGit(repoRoot, ['stash', 'apply', targetRef], runner);
  if (applyRes.exitCode !== 0) {
    const unmerged = await listUnmergedFiles(repoRoot, runner);
    for (const rel of unmerged) {
      const side = prefer === 'remote' ? '--ours' : '--theirs';
      await runGit(repoRoot, ['checkout', side, '--', rel], runner);
      await runGit(repoRoot, ['reset', 'HEAD', '--', rel], runner);
    }
  }
  if (topSha === recordedSha) {
    await runGit(repoRoot, ['stash', 'drop', 'stash@{0}'], runner);
  }
}

async function collectDraftsUnder(repoRoot: string, dir: string): Promise<string[]> {
  let items: import('node:fs').Dirent[];
  try {
    items = await fs.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return [];
    throw err;
  }
  const found: string[] = [];
  for (const item of items) {
    if (item.name.startsWith('.')) continue;
    const full = path.join(dir, item.name);
    if (item.isDirectory()) {
      found.push(...(await collectDraftsUnder(repoRoot, full)));
    } else if (item.isFile() && /\.mdx?$/i.test(item.name)) {
      const raw = await fs.readFile(full, 'utf8');
      if (parseArticle(raw).status === 'draft') {
        found.push(path.relative(repoRoot, full).split(path.sep).join('/'));
      }
    }
  }
  return found.sort();
}

async function findCommittedDraftPathsSinceBase(
  repoRoot: string,
  originBaseRef: string,
  subPath: string,
  runner: CommandRunner,
): Promise<string[]> {
  const pathArgs = subPath && subPath !== '.' ? ['--', subPath] : [];
  const diff = await runGit(repoRoot, ['diff', '--name-only', `${originBaseRef}...HEAD`, ...pathArgs], runner);
  if (diff.exitCode !== 0 || !diff.stdout.trim()) return [];
  const candidates = diff.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /\.mdx?$/i.test(l));
  const drafts: string[] = [];
  for (const rel of candidates) {
    const show = await runGit(repoRoot, ['show', `HEAD:${rel}`], runner);
    if (show.exitCode === 0 && parseArticle(show.stdout).status === 'draft') {
      drafts.push(rel);
    }
  }
  return drafts;
}

async function countAheadCommits(
  repoRoot: string,
  baseRef: string,
  headRef: string,
  runner: CommandRunner,
): Promise<number> {
  const out = await runGitChecked(repoRoot, ['rev-list', '--count', `${baseRef}..${headRef}`], runner);
  return Number.parseInt(out.stdout.trim(), 10) || 0;
}

async function preparePushRepo(
  repoRoot: string,
  branch: string,
  username: string,
  baseBranch: string,
  originBaseRef: string,
  runner: CommandRunner,
): Promise<void> {
  await ensureOnBranch(repoRoot, branch, runner);
  await ensureGitIdentity(repoRoot, username, runner);
  await ensureSyncGitignore(repoRoot, runner);
  await runGitChecked(repoRoot, ['fetch', '--prune', 'origin'], runner);
  if (!(await refExists(repoRoot, originBaseRef, runner))) {
    await seedEmptyRemoteBranch(repoRoot, baseBranch, runner);
  }
  await syncLocalBaseRef(repoRoot, baseBranch, runner);
}

async function stageAndCommitPushChanges(
  entry: WikiEntry,
  originBaseRef: string,
  opts: PushOptions | undefined,
  runner: CommandRunner,
): Promise<{ committed: boolean; excludedDrafts: string[] }> {
  const repoRoot = entry.repoRoot;
  const includeDrafts = opts?.includeDrafts ?? false;
  const diskDrafts = await collectDraftsUnder(repoRoot, entry.path);
  await runGitChecked(repoRoot, ['add', '-A'], runner);

  const excludedDrafts = includeDrafts ? [] : await unstageDrafts(entry, originBaseRef, diskDrafts, runner);
  const hasStaged = (await runGit(repoRoot, ['diff', '--cached', '--quiet'], runner)).exitCode !== 0;
  if (!hasStaged) return { committed: false, excludedDrafts };

  const commitMsg = opts?.message ?? `chore(wiki): sync ${entry.slug} updates`;
  await runGitChecked(repoRoot, ['commit', '-m', commitMsg], runner);
  return { committed: true, excludedDrafts };
}

async function unstageDrafts(
  entry: WikiEntry,
  originBaseRef: string,
  diskDrafts: string[],
  runner: CommandRunner,
): Promise<string[]> {
  const repoRoot = entry.repoRoot;
  const committedDrafts = await findCommittedDraftPathsSinceBase(repoRoot, originBaseRef, entry.subPath, runner);
  const allDrafts = Array.from(new Set([...diskDrafts, ...committedDrafts])).sort();
  for (const relPath of allDrafts) {
    const inBase = (await runGit(repoRoot, ['cat-file', '-e', `${originBaseRef}:${relPath}`], runner)).exitCode === 0;
    if (inBase) {
      await runGitChecked(repoRoot, ['reset', '-q', originBaseRef, '--', relPath], runner);
    } else {
      await runGit(repoRoot, ['rm', '--cached', '-f', '--ignore-unmatch', '--', relPath], runner);
    }
  }
  return diskDrafts;
}

async function pushBranchIfAhead(
  repoRoot: string,
  branch: string,
  aheadCount: number,
  runner: CommandRunner,
): Promise<boolean> {
  if (aheadCount <= 0) return false;
  const remoteBranchRef = `refs/remotes/origin/${branch}`;
  const remoteBranchSha = (await refExists(repoRoot, remoteBranchRef, runner))
    ? await revParse(repoRoot, remoteBranchRef, runner)
    : undefined;
  const headSha = await revParse(repoRoot, 'HEAD', runner);
  if (remoteBranchSha === headSha) return false;
  await pushUserBranch(repoRoot, branch, runner);
  return true;
}

async function syncPushChangeRequest(args: {
  forge: ForgeAdapter;
  entry: WikiEntry;
  repoRoot: string;
  branch: string;
  baseBranch: string;
  originBaseRef: string;
  username: string;
  aheadCount: number;
  pushed: boolean;
  prefer: RebasePreference;
  opts?: PushOptions;
  runner: CommandRunner;
}): Promise<{ openPr: ForgeChangeRequest | null; prCreated: boolean; pushed: boolean; merged: boolean }> {
  const { forge, entry, repoRoot, branch, baseBranch, originBaseRef, username, aheadCount, prefer, opts, runner } =
    args;
  let { pushed } = args;
  let openPr = await forge.findOpenChangeRequest({ headBranch: branch, baseBranch });
  let prCreated = false;

  if (openPr) {
    if (opts?.title !== undefined || opts?.body !== undefined) {
      await forge.updateChangeRequest({ number: openPr.number, title: opts.title, body: opts.body });
    }
  } else if (aheadCount > 0) {
    if (!pushed) {
      await pushUserBranch(repoRoot, branch, runner);
      pushed = true;
    }
    openPr = await forge.createChangeRequest({
      headBranch: branch,
      baseBranch,
      title: opts?.title ?? `sync(${username}): update ${entry.slug}`,
      body: opts?.body ?? `Automated diffwiki sync for \`${entry.slug}\` from branch \`${branch}\`.`,
    });
    prCreated = true;
  }

  if (!opts?.merge || !openPr) {
    return { openPr, prCreated, pushed, merged: false };
  }

  const mergeRes = await mergeOpenChangeRequest({
    forge,
    openPr,
    repoRoot,
    branch,
    baseBranch,
    originBaseRef,
    prefer,
    runner,
  });
  return {
    openPr: mergeRes.openPr,
    prCreated,
    pushed: pushed || mergeRes.pushed,
    merged: true,
  };
}

async function mergeOpenChangeRequest(args: {
  forge: ForgeAdapter;
  openPr: ForgeChangeRequest;
  repoRoot: string;
  branch: string;
  baseBranch: string;
  originBaseRef: string;
  prefer: RebasePreference;
  runner: CommandRunner;
}): Promise<{ openPr: ForgeChangeRequest; pushed: boolean }> {
  const { forge, repoRoot, branch, baseBranch, originBaseRef, prefer, runner } = args;
  let { openPr } = args;
  let pushed = false;

  if (!openPr.conflictFree) {
    await runGitChecked(repoRoot, ['fetch', '--prune', 'origin'], runner);
    await rebaseWithAutostash(repoRoot, originBaseRef, prefer, runner);
    await pushUserBranch(repoRoot, branch, runner);
    pushed = true;
    const refreshed = await forge.findOpenChangeRequest({ headBranch: branch, baseBranch });
    if (!refreshed || !refreshed.conflictFree) {
      throw new SyncConflictError([], `pull request still reports conflicts after rebasing onto origin/${baseBranch}`);
    }
    openPr = refreshed;
  }

  await forge.squashMergeChangeRequest({ number: openPr.number });
  await pushAutostashIfNeeded(repoRoot, runner);
  await runGitChecked(repoRoot, ['fetch', '--prune', 'origin'], runner);
  await syncLocalBaseRef(repoRoot, baseBranch, runner);
  await runGitChecked(repoRoot, ['reset', '--hard', originBaseRef], runner);
  await popAutostash(repoRoot, runner, prefer);
  return { openPr, pushed };
}
