import fs from 'node:fs/promises';
import path from 'node:path';
import { stringify as stringifyYaml } from 'yaml';
import {
  clearConfigValue,
  PROJECT_CONFIG_FILE,
  readConfig,
  readProjectConfig,
  readProtectedProjectConfig,
  setProjectTitle,
} from './config';
import {
  DiffwikiError,
  DirtyWikiCloneError,
  InvalidTargetError,
  NoDefaultWikiError,
  WikiAlreadyAddedError,
  WikiExistsError,
  WikiNotFoundError,
  WikiReadOnlyError,
  WikiSourceNotFoundError,
  WorktreeNotAllowedError,
} from './errors';
import {
  defaultCommandRunner,
  normalizeGitRemoteUrl,
  parseGitUrl,
  tryResolveForge,
  type CommandRunner,
  type ForgeAdapter,
} from './forge';
import {
  cloneRepo,
  defaultRemoteBranch,
  ensureGitRepo,
  GitCommandError,
  gitToplevel,
  isLinkedWorktree,
  isRepoDirtyOrUnpushed,
  pullFastForward,
  remoteOriginUrl,
  repoId,
  repoRemoteName,
  upstreamStatus,
} from '@diffwiki/tsutils/server/gitx';
import { createLibLogger } from '@diffwiki/tsutils/logx';
import { ensureWikiMeta } from './meta';
import {
  computeWikiId,
  normalizeSubPath,
  readRegistry,
  registerWiki,
  unregisterWiki,
  wikiDir,
  wikiRepoDir,
} from './store';
import { defineService, type BaseServiceDeps, type ServiceInstance } from '@diffwiki/tsutils/service';
import { slugify } from '@diffwiki/tsutils/slug';
import type { Audience, ContributionAccessResult, ProjectConfig, WikiEntry, WikiSource } from './types';
import { evaluateContributionAccess, UserService, type UserServiceApi } from './user';
import { isManagedWorktreePath } from './drafts/worktrees';

// types -----------------------------------------------------------------------

export interface AddWikiOptions {
  /** Local filesystem path ('.' or directory) OR remote Git URL / owner/repo shorthand. */
  target: string;
  /** Optional subdirectory inside the Git repository. */
  subPath?: string;
  /** Explicit URL-safe wiki slug (cannot contain '.'). */
  slug?: string;
  /** Optional audience (for example 'system' for hidden internal wikis). */
  audience?: Audience;
  /** Allow file:// URLs (for offline test suites). */
  allowFileProtocol?: boolean;
  forge?: ForgeAdapter;
  runner?: CommandRunner;
}

export interface InitWikiOptions {
  cwd: string;
  wikiPath?: string;
  slug?: string;
  title?: string;
  forge?: ForgeAdapter;
  runner?: CommandRunner;
}

export interface RemoveWikiOptions {
  /** Delete the managed clone directory `wikis/<slug>/repo` (keeps `meta/`). Default: false. */
  deleteClone?: boolean;
  /** Force deletion of a dirty or unpushed managed clone when `deleteClone` is true. */
  force?: boolean;
  runner?: CommandRunner;
}

export interface RefreshWikiOptions {
  forge?: ForgeAdapter;
  runner?: CommandRunner;
}

export interface UpdateWikiTitleOptions {
  /** Also update `title` in `diffwiki.yaml` when the wiki is writable. Defaults to false. */
  syncConfig?: boolean;
}

export interface CheckWritableOptions {
  forge?: ForgeAdapter;
  runner?: CommandRunner;
  /** Optional repo root to enforce protected `origin/main:diffwiki.yaml` contributions policy. */
  repoRoot?: string;
  /** Optional explicit actor handle for `contributions.contributors` allowlist checks. */
  actor?: string;
  /** Optional actor team slugs (e.g. `@difflab-io/core`) for allowlist checks. */
  actorTeams?: string[];
}

export interface OpenWikiUrlOptions {
  url: string;
  subPath?: string;
  slug?: string;
  allowFileProtocol?: boolean;
  forge?: ForgeAdapter;
  runner?: CommandRunner;
}

export interface OpenWikiUrlResult {
  wiki: WikiEntry;
  created: boolean;
}

export interface DiscoveredWikiSource {
  repoRoot: string;
  contentPath: string;
  subPath: string;
  title?: string;
  config?: ProjectConfig;
  detectedVia: 'diffwiki.yaml' | 'docs' | 'subpath';
}

export interface WikiGitStatus {
  branch?: string;
  ahead: number;
  behind: number;
  hasUpstream: boolean;
}

export interface CoreWikiServiceDeps extends BaseServiceDeps {
  readonly user: UserServiceApi;
  readonly runner: CommandRunner;
  readonly forge?: ForgeAdapter;
}

export type CoreWikiServiceApi = ServiceInstance<typeof CoreWikiService>;

// api -------------------------------------------------------------------------

const log = createLibLogger('diffwiki', 'wikis');

export async function listWikis(): Promise<WikiEntry[]> {
  return (await readRegistry()).wikis;
}

export async function findWiki(slug: string): Promise<WikiEntry | undefined> {
  return (await readRegistry()).wikis.find((w) => w.slug === slug);
}

export async function findWikiById(id: string): Promise<WikiEntry | undefined> {
  return (await readRegistry()).wikis.find((w) => w.id === id);
}

export async function findWikiByRemote(remoteUrl: string, subPath?: string): Promise<WikiEntry | undefined> {
  const normUrl = normalizeGitRemoteUrl(remoteUrl);
  const normSub = subPath ? normalizeSubPath(subPath) : undefined;
  const matching = (await listWikis()).filter(
    (w) => w.source.remoteUrl && normalizeGitRemoteUrl(w.source.remoteUrl) === normUrl,
  );
  if (normSub !== undefined) {
    return matching.find((w) => normalizeSubPath(w.subPath) === normSub);
  }
  const rootDefaults = new Set(['.', 'wiki', 'docs']);
  return (
    matching.find((w) => rootDefaults.has(normalizeSubPath(w.subPath))) ??
    matching.find((w) => !normalizeSubPath(w.subPath).includes('/'))
  );
}

/** Throw `WikiReadOnlyError` when `entry.writable` is false. */
export function assertWikiWritable(entry: Pick<WikiEntry, 'slug' | 'writable'>, action = 'edit'): void {
  if (!entry.writable) {
    log.debug(`blocking read-only action "${action}" on wiki "${entry.slug}"`);
    throw new WikiReadOnlyError(entry.slug, action);
  }
}

/**
 * Determine whether the current user can push branches to a wiki's Git source:
 * - Local-only repository (no remoteUrl): writable = true (unless `diffwiki.yaml` sets `contributions.mode: read-only`)
 * - Remote repository with supported ForgeAdapter: `forge.canPush()` intersected with protected `origin/main:diffwiki.yaml` policy
 * - Remote repository without a forge adapter: writable = false
 */
export async function checkWikiWritable(source: WikiSource, opts?: CheckWritableOptions): Promise<boolean> {
  const runner = opts?.runner ?? defaultCommandRunner;
  const protectedConfig = opts?.repoRoot
    ? await readProtectedProjectConfig(opts.repoRoot, { baseBranch: source.defaultBranch, runner }).catch(
        () => undefined,
      )
    : undefined;

  if (!source.remoteUrl) {
    const policy = evaluateContributionAccess(protectedConfig?.contributions, {
      canPush: true,
      actor: opts?.actor,
      actorTeams: opts?.actorTeams,
    });
    log.debug(`wiki source has no remote URL; policy mode=${policy.mode}, allowed=${policy.allowed}`);
    return policy.allowed && !policy.requiresFork;
  }
  if (/^file:\/\//i.test(source.remoteUrl) && !opts?.forge) {
    log.debug(`file:// remote ${source.remoteUrl} has no forge adapter; marking writable=false`);
    return false;
  }
  const forge = opts?.forge ?? tryResolveForge(source.remoteUrl, runner);
  if (!forge) {
    log.debug(`no forge adapter for remote ${source.remoteUrl}; marking writable=false`);
    return false;
  }
  try {
    const canPush = await forge.canPush();
    let actor = opts?.actor;
    if (!actor && protectedConfig?.contributions?.contributors?.length) {
      actor = await forge.resolveDefaultUser().catch(() => undefined);
    }
    const policy = evaluateContributionAccess(protectedConfig?.contributions, {
      canPush,
      actor,
      actorTeams: opts?.actorTeams,
    });
    const writable = canPush && policy.allowed && !policy.requiresFork;
    log.debug(
      `forge permission check for ${source.remoteUrl}: canPush=${canPush}, policy=${policy.mode}, writable=${writable}`,
    );
    return writable;
  } catch (err) {
    log.debug(`forge permission check failed for ${source.remoteUrl}: ${String(err)}; marking writable=false`);
    return false;
  }
}

/**
 * Evaluate full protected `origin/main:diffwiki.yaml` write access for an existing
 * wiki entry, distinguishing direct contributor writes from `fork-pr` and `read-only`.
 */
export async function checkWikiWritePolicy(
  entry: Pick<WikiEntry, 'slug' | 'repoRoot' | 'source' | 'writable'>,
  opts?: CheckWritableOptions,
): Promise<ContributionAccessResult> {
  const runner = opts?.runner ?? defaultCommandRunner;
  const protectedConfig = await readProtectedProjectConfig(entry.repoRoot, {
    baseBranch: entry.source.defaultBranch,
    runner,
  }).catch(() => undefined);

  if (!entry.source.remoteUrl) {
    return evaluateContributionAccess(protectedConfig?.contributions, {
      canPush: true,
      actor: opts?.actor,
      actorTeams: opts?.actorTeams,
    });
  }

  const forge = opts?.forge;
  const canPush = forge ? await forge.canPush().catch(() => false) : entry.writable;
  let actor = opts?.actor;
  if (!actor && forge && protectedConfig?.contributions?.contributors?.length) {
    actor = await forge.resolveDefaultUser().catch(() => undefined);
  }
  return evaluateContributionAccess(protectedConfig?.contributions, {
    canPush,
    actor,
    actorTeams: opts?.actorTeams,
  });
}

/**
 * Register a wiki from either a local Git repository path or a remote Git URL.
 * Throws `WikiAlreadyAddedError` if the same repo + subpath is already remembered.
 */
export async function addWiki(opts: AddWikiOptions): Promise<WikiEntry> {
  const target = opts.target.trim();
  if (!target) throw new InvalidTargetError(opts.target, 'expected a local path or Git URL');

  if (await isExistingLocalDir(target)) {
    return addLocalWiki(target, opts);
  }
  return addRemoteWiki(target, opts);
}

/**
 * Idempotently open a Git URL: if a remembered wiki already matches the URL +
 * optional subpath, return it immediately without recloning; otherwise clone,
 * discover (`diffwiki.yaml` or `docs/`), check push permission, and remember it.
 */
export async function openWikiByUrl(opts: OpenWikiUrlOptions): Promise<OpenWikiUrlResult> {
  const parsed = parseGitUrl(opts.url, { allowFileProtocol: opts.allowFileProtocol });
  const subPath = opts.subPath ?? parsed.subPath;
  const existing = await findWikiByRemote(parsed.remoteUrl, subPath);
  if (existing) {
    log.debug(`reusing remembered wiki "${existing.slug}" for ${parsed.remoteUrl}`);
    return { wiki: existing, created: false };
  }
  const wiki = await addRemoteWiki(opts.url, {
    target: opts.url,
    subPath,
    slug: opts.slug,
    allowFileProtocol: opts.allowFileProtocol,
    forge: opts.forge,
    runner: opts.runner,
  });
  return { wiki, created: true };
}

/**
 * Initialize a new single-path `diffwiki.yaml` in `opts.cwd`, ensure a Git repo,
 * create the content directory, and register it in `wikis.json`.
 */
export async function initWiki(opts: InitWikiOptions): Promise<WikiEntry> {
  const cwd = await fs.realpath(path.resolve(opts.cwd)).catch(() => path.resolve(opts.cwd));
  const root = await ensureGitRepo(cwd);
  if ((await isLinkedWorktree(cwd)) && !isManagedWorktreePath(cwd)) throw new WorktreeNotAllowedError(root);

  const wikiRel = normalizeSubPath(opts.wikiPath ?? 'wiki');
  const absContent = path.resolve(cwd, wikiRel);
  await fs.mkdir(absContent, { recursive: true });

  const configData: Record<string, unknown> = {
    ...(opts.title ? { title: opts.title } : {}),
    path: wikiRel,
  };
  await fs.writeFile(path.join(cwd, PROJECT_CONFIG_FILE), stringifyYaml(configData), 'utf8');

  const relFromRepo = normalizeSubPath(path.relative(root, absContent));
  const id = await computeWikiId(root, relFromRepo);
  const existingById = await findWikiById(id);
  if (existingById) return existingById;

  const remoteUrl = await remoteOriginUrl(root);
  const forgeAdapter = opts.forge ?? (remoteUrl ? tryResolveForge(remoteUrl, opts.runner) : null);
  const source: WikiSource = {
    kind: remoteUrl ? 'remote' : 'local',
    ...(remoteUrl ? { remoteUrl } : {}),
    ...(forgeAdapter ? { forge: forgeAdapter.kind } : {}),
    ...(remoteUrl ? { defaultBranch: await defaultRemoteBranch(root) } : {}),
  };
  const writable = await checkWikiWritable(source, { forge: opts.forge, runner: opts.runner, repoRoot: root });

  const baseName = opts.slug ?? (await repoRemoteName(root)) ?? path.basename(cwd);
  const slug = await allocateSlug(baseName, opts.slug !== undefined);

  const entry: WikiEntry = {
    id,
    slug,
    ...(opts.title ? { title: opts.title } : {}),
    source,
    path: absContent,
    repoRoot: root,
    subPath: relFromRepo,
    managed: false,
    writable,
    writableCheckedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
  };
  await registerWikiWithMeta(entry);
  log.debug(`initialized local wiki "${entry.slug}" at ${entry.path} (writable=${entry.writable})`);
  return entry;
}

/**
 * Pull remote updates (when a remote exists) and recompute cached `writable`
 * permission for one wiki or all remembered wikis.
 */
export async function refreshWiki(slug?: string, opts?: RefreshWikiOptions): Promise<WikiEntry[]> {
  const runner = opts?.runner ?? defaultCommandRunner;
  const targets = slug ? [await requireWiki(slug)] : await listWikis();
  const updated: WikiEntry[] = [];
  for (const entry of targets) {
    let defaultBranch = entry.source.defaultBranch;
    if (entry.source.remoteUrl) {
      try {
        const pulled = await pullFastForward(entry.repoRoot, runner);
        defaultBranch = pulled.branch;
        log.debug(`refreshed repo for wiki "${entry.slug}" (updated=${pulled.updated})`);
      } catch (err) {
        log.debug(`refresh pull skipped/failed for wiki "${entry.slug}": ${String(err)}`);
      }
    }
    const writable = await checkWikiWritable(entry.source, {
      forge: opts?.forge,
      runner,
      repoRoot: entry.repoRoot,
    });
    const next: WikiEntry = {
      ...entry,
      source: { ...entry.source, ...(defaultBranch ? { defaultBranch } : {}) },
      writable,
      writableCheckedAt: new Date().toISOString(),
    };
    await registerWikiWithMeta(next);
    updated.push(next);
  }
  return updated;
}

/**
 * Unregister a wiki from `wikis.json`. Leaves files on disk untouched by default.
 * Deleting a managed clone requires `deleteClone: true`, deletes ONLY `wikis/<slug>/repo`
 * (keeping `wikis/<slug>/meta` intact), refuses dirty/unpushed clones unless `force: true`,
 * and never deletes user-owned checkouts or the migrated `personal` wiki.
 */
export async function removeWiki(slug: string, opts?: RemoveWikiOptions): Promise<WikiEntry> {
  const entry = await findWiki(slug);
  if (!entry) throw new WikiNotFoundError(slug);

  const shouldDeleteClone = opts?.deleteClone === true && entry.managed && entry.slug !== 'personal';
  if (shouldDeleteClone) {
    const repoPath = wikiRepoDir(entry.slug);
    const status = await isRepoDirtyOrUnpushed(repoPath, opts?.runner ?? defaultCommandRunner);
    if ((status.dirty || status.unpushed) && !opts?.force) {
      throw new DirtyWikiCloneError(entry.slug, status.reason ?? 'local changes present');
    }
  }

  await unregisterWiki(entry.slug);
  if (shouldDeleteClone) {
    await fs.rm(wikiRepoDir(entry.slug), { recursive: true, force: true });
    log.debug(`deleted managed clone for wiki "${entry.slug}" (preserved meta/)`);
  } else {
    log.debug(`unregistered wiki "${entry.slug}" (left disk files untouched)`);
  }

  const config = await readConfig();
  if (config.defaultWiki === entry.slug) {
    await clearConfigValue('defaultWiki');
  }
  return entry;
}

/**
 * Discover a wiki inside `repoRoot` (optionally scoped to `requestedSubPath`):
 * 1. If `requestedSubPath` is provided, inspect `<repoRoot>/<subPath>/diffwiki.yaml`
 *    else use `<repoRoot>/<subPath>` if it is an existing directory.
 * 2. Otherwise inspect `<repoRoot>/diffwiki.yaml` (resolving its single `path`),
 *    else fall back to `<repoRoot>/docs/` if it is an existing directory.
 * 3. Otherwise throw `WikiSourceNotFoundError`.
 */
export async function discoverWikiInRepo(
  repoRoot: string,
  requestedSubPath?: string,
  sourceLabel?: string,
): Promise<DiscoveredWikiSource> {
  const absRoot = path.resolve(repoRoot);
  const label = sourceLabel ?? absRoot;

  if (requestedSubPath && normalizeSubPath(requestedSubPath) !== '.') {
    return discoverSubPathWiki(absRoot, normalizeSubPath(requestedSubPath), label);
  }

  const rootConfig = await readProjectConfig(absRoot);
  if (rootConfig) {
    const resolved = path.resolve(absRoot, rootConfig.path);
    assertWithin(absRoot, resolved, rootConfig.path);
    if (!(await isDirectory(resolved))) throw new WikiSourceNotFoundError(label);
    const rel = path.relative(absRoot, resolved).split(path.sep).join('/') || '.';
    return {
      repoRoot: absRoot,
      contentPath: resolved,
      subPath: rel,
      title: rootConfig.title,
      config: rootConfig,
      detectedVia: 'diffwiki.yaml',
    };
  }

  const docsDir = path.join(absRoot, 'docs');
  if (await isDirectory(docsDir)) {
    return { repoRoot: absRoot, contentPath: docsDir, subPath: 'docs', detectedVia: 'docs' };
  }

  throw new WikiSourceNotFoundError(label);
}

/**
 * Resolve the registered wiki that contains `cwd`: prefers the most specific
 * matching content path, then falls back to a wiki sharing the same repo root.
 */
export async function resolveCwdWiki(cwd: string): Promise<WikiEntry | undefined> {
  const abs = path.resolve(cwd);
  const all = (await readRegistry()).wikis;
  const bestByPath = findLongestMatchingWiki(all, abs, (w) => w.path);
  if (bestByPath) return bestByPath;

  const top = await gitToplevel(abs);
  if (top) {
    const absTop = path.resolve(top);
    const sameRoot = all.filter((w) => path.resolve(w.repoRoot) === absTop);
    if (sameRoot.length === 1) return sameRoot[0];
    const id = await repoId(absTop);
    if (id) {
      const sameId = all.filter((w) => w.id.startsWith(`${id}#`));
      if (sameId.length === 1) return sameId[0];
    }
  }

  return findLongestMatchingWiki(all, abs, (w) => w.repoRoot);
}

/** Branch + upstream status for a wiki from its repository root. */
export async function wikiGitStatus(entry: WikiEntry): Promise<WikiGitStatus | undefined> {
  if (!entry.repoRoot) return undefined;
  const top = await gitToplevel(entry.repoRoot);
  if (!top) return undefined;
  const s = await upstreamStatus(entry.repoRoot);
  return { branch: s.branch, ahead: s.ahead, behind: s.behind, hasUpstream: s.hasUpstream };
}

/**
 * Update a remembered wiki's display name (`title`) in `~/.diffwiki/wikis.json`
 * without altering its stable `id`, `slug`, Git `source`, or clone `path`.
 * When `opts.syncConfig` is true, also updates `title` in the wiki's
 * `diffwiki.yaml` (requires a writable wiki).
 */
export async function updateWikiTitle(slug: string, title: string, opts?: UpdateWikiTitleOptions): Promise<WikiEntry> {
  const trimmed = title.trim();
  if (!trimmed) {
    throw new InvalidTargetError(slug, 'wiki display title cannot be empty');
  }
  const entry = await requireWiki(slug);
  if (opts?.syncConfig) {
    assertWikiWritable(entry, 'sync diffwiki.yaml title');
    const configDir = await resolveWikiConfigDir(entry);
    await setProjectTitle(configDir, trimmed);
  }
  const updated: WikiEntry = { ...entry, title: trimmed };
  await registerWiki(updated);
  log.info(`updated wiki "${slug}" display title to "${trimmed}"`, {
    slug,
    title: trimmed,
    syncConfig: Boolean(opts?.syncConfig),
  });
  return updated;
}

/** Resolve a target wiki slug: explicit slug -> cwd wiki -> config.defaultWiki. */
export async function resolveDefaultWiki(explicitSlug?: string, cwd = process.cwd()): Promise<WikiEntry> {
  if (explicitSlug) return requireWiki(explicitSlug);
  const cwdWiki = await resolveCwdWiki(cwd);
  if (cwdWiki) return cwdWiki;
  const defaultSlug = (await readConfig()).defaultWiki;
  if (!defaultSlug) throw new NoDefaultWikiError();
  return requireWiki(defaultSlug);
}

export const CoreWikiService = defineService({
  name: 'wiki',
  defaults: (): CoreWikiServiceDeps => ({
    user: UserService.default,
    runner: defaultCommandRunner,
  }),
  create: ({ deps, logger }) => ({
    list: () => listWikis(),
    find: (slug: string) => findWiki(slug),
    findById: (id: string) => findWikiById(id),
    findByRemote: (remoteUrl: string, subPath?: string) => findWikiByRemote(remoteUrl, subPath),
    resolveDefault: (explicitSlug?: string) => resolveDefaultWiki(explicitSlug),

    async add(opts: AddWikiOptions) {
      const entry = await addWiki({ runner: deps.runner, forge: deps.forge, ...opts });
      logger.debug('wiki.added', { slug: entry.slug, kind: entry.source.kind, writable: entry.writable });
      return entry;
    },

    async openByUrl(opts: OpenWikiUrlOptions) {
      const result = await openWikiByUrl({ runner: deps.runner, forge: deps.forge, ...opts });
      logger.debug('wiki.opened_by_url', { slug: result.wiki.slug, created: result.created });
      return result;
    },

    async init(opts: InitWikiOptions) {
      const entry = await initWiki({ runner: deps.runner, ...opts });
      logger.debug('wiki.initialized', { slug: entry.slug, path: entry.path });
      return entry;
    },

    async refresh(slug?: string, opts?: RefreshWikiOptions) {
      const refreshed = await refreshWiki(slug, { runner: deps.runner, forge: deps.forge, ...opts });
      logger.debug('wiki.refreshed', { slug: slug ?? 'all', count: refreshed.length });
      return refreshed;
    },

    async remove(slug: string, opts?: RemoveWikiOptions) {
      const removed = await removeWiki(slug, { runner: deps.runner, ...opts });
      logger.debug('wiki.removed', { slug, deleteClone: Boolean(opts?.deleteClone) });
      return removed;
    },

    async updateTitle(slug: string, title: string, opts?: UpdateWikiTitleOptions) {
      const updated = await updateWikiTitle(slug, title, opts);
      logger.debug('wiki.title_updated', { slug, title: updated.title, syncConfig: Boolean(opts?.syncConfig) });
      return updated;
    },
  }),
});

// helpers ---------------------------------------------------------------------

async function resolveWikiConfigDir(entry: WikiEntry): Promise<string> {
  const subConfig = path.join(entry.path, PROJECT_CONFIG_FILE);
  try {
    await fs.access(subConfig);
    return entry.path;
  } catch {
    return entry.repoRoot;
  }
}

async function registerWikiWithMeta(entry: WikiEntry): Promise<void> {
  await registerWiki(entry);
  if (!entry.writable) return;
  try {
    await fs.access(entry.path);
  } catch {
    return;
  }
  try {
    await ensureWikiMeta(entry);
  } catch (err) {
    throw new DiffwikiError(
      `Wiki ${entry.slug} registered, but metadata setup failed: ${String(err)}. Repair with: diffwiki meta init ${entry.slug}`,
    );
  }
}

async function requireWiki(slug: string): Promise<WikiEntry> {
  const entry = await findWiki(slug);
  if (!entry) throw new WikiNotFoundError(slug);
  return entry;
}

async function isExistingLocalDir(target: string): Promise<boolean> {
  if (/^(https?:|ssh:|file:|git@)/i.test(target)) return false;
  try {
    return (await fs.stat(path.resolve(target))).isDirectory();
  } catch {
    return false;
  }
}

async function addLocalWiki(targetDir: string, opts: AddWikiOptions): Promise<WikiEntry> {
  const absTarget = await fs.realpath(path.resolve(targetDir)).catch(() => path.resolve(targetDir));
  const root = await ensureGitRepo(absTarget);
  if ((await isLinkedWorktree(absTarget)) && !isManagedWorktreePath(absTarget)) throw new WorktreeNotAllowedError(root);

  const relFromTarget = path.relative(root, absTarget).split(path.sep).join('/');
  const requestedSub = opts.subPath ?? (relFromTarget && relFromTarget !== '.' ? relFromTarget : undefined);
  const discovered = await discoverWikiInRepo(root, requestedSub, absTarget);
  const id = await computeWikiId(root, discovered.subPath);

  const already = await findWikiById(id);
  if (already) throw new WikiAlreadyAddedError(already.slug);

  const remoteUrl = await remoteOriginUrl(root);
  const forgeAdapter = opts.forge ?? (remoteUrl ? tryResolveForge(remoteUrl, opts.runner) : null);
  const source: WikiSource = {
    kind: remoteUrl ? 'remote' : 'local',
    ...(remoteUrl ? { remoteUrl } : {}),
    ...(forgeAdapter ? { forge: forgeAdapter.kind } : {}),
    ...(remoteUrl ? { defaultBranch: await defaultRemoteBranch(root) } : {}),
  };
  const writable = await checkWikiWritable(source, { forge: opts.forge, runner: opts.runner, repoRoot: root });

  const defaultBase =
    opts.slug ??
    ((await repoRemoteName(root)) ?? path.basename(root)) +
      (discovered.subPath !== '.' && discovered.subPath !== 'docs' && discovered.subPath !== 'wiki'
        ? `-${discovered.subPath.replace(/\//g, '-')}`
        : '');
  const slug = await allocateSlug(defaultBase, opts.slug !== undefined);

  const entry: WikiEntry = {
    id,
    slug,
    ...(discovered.title ? { title: discovered.title } : {}),
    source,
    path: discovered.contentPath,
    repoRoot: root,
    subPath: discovered.subPath,
    managed: false,
    writable,
    writableCheckedAt: new Date().toISOString(),
    ...(opts.audience ? { audience: opts.audience } : {}),
    createdAt: new Date().toISOString(),
  };
  await registerWikiWithMeta(entry);
  log.debug(
    `added local wiki "${entry.slug}" via ${discovered.detectedVia} (${entry.path}, writable=${entry.writable})`,
  );
  return entry;
}

async function addRemoteWiki(rawUrl: string, opts: AddWikiOptions): Promise<WikiEntry> {
  const parsed = parseGitUrl(rawUrl, { allowFileProtocol: opts.allowFileProtocol });
  const subPath = opts.subPath ?? parsed.subPath;

  const existingByRemote = await findWikiByRemote(parsed.remoteUrl, subPath);
  if (existingByRemote) throw new WikiAlreadyAddedError(existingByRemote.slug);

  const baseSlug =
    opts.slug ??
    (subPath && subPath !== '.' && subPath !== 'docs' && subPath !== 'wiki'
      ? `${parsed.repo}-${subPath.replace(/\//g, '-')}`
      : parsed.repo);
  const slug = await allocateSlug(baseSlug, opts.slug !== undefined);
  const destRepo = wikiRepoDir(slug);
  const runner = opts.runner ?? defaultCommandRunner;

  let cloned = false;
  try {
    try {
      await cloneRepo(parsed.remoteUrl, destRepo, runner);
    } catch (err) {
      if (err instanceof GitCommandError) throw new DiffwikiError(err.message);
      throw err;
    }
    cloned = true;
    const discovered = await discoverWikiInRepo(destRepo, subPath, parsed.remoteUrl);
    const id = await computeWikiId(destRepo, discovered.subPath);

    const dupById = await findWikiById(id);
    if (dupById) {
      await fs.rm(wikiDir(slug), { recursive: true, force: true });
      throw new WikiAlreadyAddedError(dupById.slug);
    }

    const defaultBranch = await defaultRemoteBranch(destRepo);
    const source: WikiSource = {
      kind: 'remote',
      remoteUrl: parsed.remoteUrl,
      ...(parsed.forge ? { forge: parsed.forge } : {}),
      defaultBranch,
    };
    const writable = await checkWikiWritable(source, { forge: opts.forge, runner, repoRoot: destRepo });

    const entry: WikiEntry = {
      id,
      slug,
      ...(discovered.title ? { title: discovered.title } : {}),
      source,
      path: discovered.contentPath,
      repoRoot: destRepo,
      subPath: discovered.subPath,
      managed: true,
      writable,
      writableCheckedAt: new Date().toISOString(),
      ...(opts.audience ? { audience: opts.audience } : {}),
      createdAt: new Date().toISOString(),
    };
    await registerWikiWithMeta(entry);
    log.debug(
      `added remote wiki "${entry.slug}" from ${parsed.remoteUrl} via ${discovered.detectedVia} (writable=${entry.writable})`,
    );
    return entry;
  } catch (err) {
    if (cloned) {
      await fs.rm(wikiDir(slug), { recursive: true, force: true }).catch(() => undefined);
    }
    throw err;
  }
}

async function allocateSlug(raw: string, strict: boolean): Promise<string> {
  if (strict && raw.includes('.')) {
    throw new InvalidTargetError(raw, 'wiki slug cannot contain "."');
  }
  const base = slugify(raw.replace(/\./g, '-')) || 'wiki';
  if (strict) {
    if (await findWiki(base)) throw new WikiExistsError(base);
    return base;
  }
  let candidate = base;
  let n = 2;
  while (await findWiki(candidate)) {
    candidate = `${base}-${n}`;
    n += 1;
  }
  return candidate;
}

async function discoverSubPathWiki(absRoot: string, norm: string, label: string): Promise<DiscoveredWikiSource> {
  const subDir = path.resolve(absRoot, norm);
  assertWithin(absRoot, subDir, norm);
  if (!(await isDirectory(subDir))) throw new WikiSourceNotFoundError(`${label}/${norm}`);

  const subConfig = await readProjectConfig(subDir);
  if (!subConfig) {
    return { repoRoot: absRoot, contentPath: subDir, subPath: norm, detectedVia: 'subpath' };
  }

  const resolved = path.resolve(subDir, subConfig.path);
  assertWithin(absRoot, resolved, subConfig.path);
  if (!(await isDirectory(resolved))) throw new WikiSourceNotFoundError(`${label}/${norm}`);
  const rel = path.relative(absRoot, resolved).split(path.sep).join('/') || '.';
  return {
    repoRoot: absRoot,
    contentPath: resolved,
    subPath: rel,
    title: subConfig.title,
    config: subConfig,
    detectedVia: 'diffwiki.yaml',
  };
}

function findLongestMatchingWiki(
  all: WikiEntry[],
  absCwd: string,
  pickDir: (w: WikiEntry) => string,
): WikiEntry | undefined {
  let best: WikiEntry | undefined;
  let bestLen = -1;
  for (const w of all) {
    const base = path.resolve(pickDir(w));
    if ((absCwd === base || absCwd.startsWith(base + path.sep)) && base.length > bestLen) {
      best = w;
      bestLen = base.length;
    }
  }
  return best;
}

async function isDirectory(target: string): Promise<boolean> {
  try {
    return (await fs.stat(target)).isDirectory();
  } catch {
    return false;
  }
}

function assertWithin(root: string, candidate: string, raw: string): void {
  if (candidate !== root && !candidate.startsWith(root + path.sep)) {
    throw new InvalidTargetError(raw, 'wiki path escapes repository root');
  }
}
