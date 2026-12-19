import fs from 'node:fs/promises';
import path from 'node:path';
import { stringify as stringifyYaml } from 'yaml';
import { atomicWriteFile } from '../config';
import { MigrationVerificationError } from '../errors';
import { defaultCommandRunner, tryResolveForge, type CommandRunner, type ForgeAdapter } from '../forge';
import { defaultRemoteBranch, gitToplevel, remoteOriginUrl } from '../git';
import { getLogger } from '../logger';
import type { CopiedFile, Migration, MigrationContext, MigrationOutcome } from '../migrate';
import { resolveHome } from '../paths';
import { PROJECT_CONFIG_FILE } from '../project';
import { computeWikiId, normalizeSubPath } from '../repo';
import { slugify } from '../slugify';
import type { Audience, Config, MigrationResult, WikiEntry, WikiRegistry, WikiSource } from '../types';
import { checkWikiWritable } from '../wikis';

// types -----------------------------------------------------------------------

export interface MigrateOptions {
  home?: string;
  /** Override destination directory for the consolidated personal wiki Git repo. */
  target?: string;
  dryRun?: boolean;
  forge?: ForgeAdapter;
  runner?: CommandRunner;
}

interface LegacyCollectionEntry {
  name: string;
  type: 'global' | 'repo' | 'external';
  path: string;
  createdAt?: string;
  audience?: Audience;
}

interface LegacyRegistryFile {
  version?: number;
  collections?: LegacyCollectionEntry[];
}

interface CopyPair {
  src: string;
  dst: string;
  label: string;
}

interface ExternalWikiPlan {
  legacy: LegacyCollectionEntry;
  slug: string;
  repoRoot: string;
  subPath: string;
}

// api -------------------------------------------------------------------------

const log = getLogger('migrate');

export const FIRST_CLASS_WIKIS_MIGRATION_ID = 'first-class-wikis';
export const FIRST_CLASS_WIKIS_TO_VERSION = '0.23.0';

/**
 * Copy-only migration script registered in `MIGRATIONS` (0.0.0 -> 0.23.0).
 * Consolidates legacy global topic collections into `<home>/wikis/personal/repo/<topic>/`,
 * copies legacy `meta/` under `wikis/<slug>/meta/`, converts repo/external entries into
 * local `WikiEntry` records, verifies byte counts and SHA-256 digests via `MigrationContext`,
 * atomically writes `wikis.json` and updates `config.json`, and leaves legacy files intact.
 */
export const firstClassWikisMigration: Migration = {
  id: FIRST_CLASS_WIKIS_MIGRATION_ID,
  fromVersion: '0.0.0',
  toVersion: FIRST_CLASS_WIKIS_TO_VERSION,
  description: 'Copy legacy v1 collections and metadata into first-class Git wikis',
  async apply(ctx: MigrationContext): Promise<MigrationOutcome> {
    const targetOverride =
      typeof ctx.options?.target === 'string' && ctx.options.target.trim().length > 0
        ? ctx.options.target.trim()
        : undefined;
    const forge = ctx.options?.forge as ForgeAdapter | undefined;
    const runner = (ctx.options?.runner as CommandRunner | undefined) ?? defaultCommandRunner;

    const result = await applyFirstClassWikisMigration({
      ctx,
      target: targetOverride,
      forge,
      runner,
    });

    const summary = ctx.dryRun
      ? `would migrate ${result.migratedWikis.length} wiki(s) (${result.copiedFiles} file(s))`
      : `migrated ${result.migratedWikis.length} wiki(s) (${result.verifiedChecksums} SHA-256 verified file(s))`;

    return {
      summary,
      copiedFiles: result.copiedFiles,
      verifiedChecksums: result.verifiedChecksums,
      legacyPathsRetained: result.legacyPathsRetained,
      warnings: result.warnings,
      details: {
        ...(result.personalRepoPath ? { personalRepoPath: result.personalRepoPath } : {}),
        migratedWikis: result.migratedWikis,
        preservedGitHistory: result.preservedGitHistory,
        ...(result.preservedRemote ? { preservedRemote: result.preservedRemote } : {}),
      },
    };
  },
};

/**
 * Direct programmatic helper to run the copy-only collections -> first-class wikis
 * migration with the full `MigrationResult` shape (also executed automatically via
 * `runMigrations()` / `diffwiki migrate` / `diffwiki update`).
 */
export async function migrateLegacyHome(opts?: MigrateOptions): Promise<MigrationResult> {
  const { assertTargetFree, copyFileVerified, copyTreeVerified, runMigrations, verifyCopies } = await import(
    '../migrate'
  );
  const home = path.resolve(opts?.home ?? resolveHome());
  const dryRun = opts?.dryRun === true;

  // When wikis.json already exists, return an explicit no-op result immediately.
  const wikisFile = path.join(home, 'wikis.json');
  if (await pathExists(wikisFile)) {
    return buildAlreadyMigratedResult(wikisFile, dryRun);
  }

  // If no custom migrations override is needed, run through the shared DIFF-304 runner
  // so `config.json` `version` and `appliedMigrations` are recorded identically.
  const run = await runMigrations({
    home,
    dryRun,
    migrations: [firstClassWikisMigration],
    options: {
      ...(opts?.target ? { target: opts.target } : {}),
      ...(opts?.forge ? { forge: opts.forge } : {}),
      ...(opts?.runner ? { runner: opts.runner } : {}),
    },
  });

  const step = run.steps.find((s) => s.id === FIRST_CLASS_WIKIS_MIGRATION_ID);
  if (step) {
    const details = step.details ?? {};
    return {
      dryRun,
      ...(typeof details.personalRepoPath === 'string' ? { personalRepoPath: details.personalRepoPath } : {}),
      migratedWikis: Array.isArray(details.migratedWikis) ? (details.migratedWikis as WikiEntry[]) : [],
      copiedFiles: step.copiedFiles ?? 0,
      verifiedChecksums: step.verifiedChecksums ?? 0,
      preservedGitHistory: Boolean(details.preservedGitHistory),
      ...(typeof details.preservedRemote === 'string' ? { preservedRemote: details.preservedRemote } : {}),
      legacyPathsRetained: step.legacyPathsRetained ?? [],
      warnings: step.warnings ?? [],
    };
  }

  // Fallback for direct invocation on an unversioned/empty home with no pending steps.
  const fallbackCtx: MigrationContext = {
    home,
    dryRun,
    fromVersion: run.fromVersion ?? '0.0.0',
    toVersion: run.toVersion,
    copyFileVerified,
    copyTreeVerified,
    verifyCopies,
    assertTargetFree,
    atomicWriteFile,
  };
  return applyFirstClassWikisMigration({
    ctx: fallbackCtx,
    target: opts?.target,
    forge: opts?.forge,
    runner: opts?.runner ?? defaultCommandRunner,
  });
}

// helpers ---------------------------------------------------------------------

async function applyFirstClassWikisMigration(args: {
  ctx: MigrationContext;
  target?: string;
  forge?: ForgeAdapter;
  runner: CommandRunner;
}): Promise<MigrationResult> {
  const { ctx, target, forge, runner } = args;
  const home = path.resolve(ctx.home);
  const dryRun = ctx.dryRun;
  const wikisFile = path.join(home, 'wikis.json');

  log.debug(`starting first-class-wikis migration check for home=${home} (dryRun=${dryRun})`);
  if (await pathExists(wikisFile)) {
    return buildAlreadyMigratedResult(wikisFile, dryRun);
  }

  const legacyState = await inspectLegacyHome(home);
  if (!legacyState.hasLegacyReg && !legacyState.hasLegacyColls) {
    log.debug('no legacy registry.json or collections/ found');
    return buildEmptyMigrationResult(dryRun, legacyState.legacyPathsRetained);
  }

  const warnings: string[] = [];
  const legacyRegistry = legacyState.hasLegacyReg
    ? await readLegacyRegistry(legacyState.legacyRegFile)
    : { collections: [] };
  const globalTopics = await discoverLegacyGlobalTopics(
    legacyRegistry.collections ?? [],
    legacyState.legacyCollsDir,
    legacyState.hasLegacyColls,
    warnings,
  );
  const hasGlobalContent = globalTopics.size > 0;
  const defaultPersonalRepo = path.join(home, 'wikis', 'personal', 'repo');
  const personalRepoPath = target ? path.resolve(target) : defaultPersonalRepo;
  const personalManaged = path.resolve(personalRepoPath) === path.resolve(defaultPersonalRepo);

  if (hasGlobalContent) {
    await ctx.assertTargetFree(personalRepoPath);
  }

  const externalPlans = await planExternalWikis(legacyRegistry.collections ?? [], hasGlobalContent, warnings);
  const { copyPairs, createdMetaDirs } = await buildMigrationManifest({
    ctx,
    home,
    globalTopics,
    externalPlans,
    personalRepoPath,
    legacyMetaDir: legacyState.legacyMetaDir,
    hasLegacyMeta: legacyState.hasLegacyMeta,
  });

  const homeHasGit = await pathExists(path.join(home, '.git'));
  const legacyRemoteUrl = homeHasGit ? await getOriginUrl(home, runner) : undefined;
  const legacyBranches = homeHasGit ? await listLocalBranches(home, runner) : [];

  log.debug(
    `planned migration: ${globalTopics.size} global topic(s), ${externalPlans.length} local/external wiki(s), ${copyPairs.length} file(s), homeHasGit=${homeHasGit}, remote=${legacyRemoteUrl ?? 'none'}`,
  );

  if (dryRun) {
    return buildDryRunResult({
      hasGlobalContent,
      personalRepoPath,
      personalManaged,
      legacyRemoteUrl,
      homeHasGit,
      externalPlans,
      copyPairs,
      legacyPathsRetained: legacyState.legacyPathsRetained,
      warnings,
    });
  }

  return executeMigration({
    ctx,
    home,
    forge,
    runner,
    hasGlobalContent,
    globalTopics,
    externalPlans,
    personalRepoPath,
    personalManaged,
    homeHasGit,
    legacyRemoteUrl,
    legacyBranches,
    copyPairs,
    createdMetaDirs,
    legacyPathsRetained: legacyState.legacyPathsRetained,
    warnings,
  });
}

async function buildAlreadyMigratedResult(wikisFile: string, dryRun: boolean): Promise<MigrationResult> {
  const existing = JSON.parse(await fs.readFile(wikisFile, 'utf8')) as WikiRegistry;
  log.debug(`wikis.json already exists with ${existing.wikis.length} wiki(s); skipping migration`);
  return {
    dryRun,
    migratedWikis: existing.wikis,
    copiedFiles: 0,
    verifiedChecksums: 0,
    preservedGitHistory: false,
    legacyPathsRetained: [],
    warnings: ['wikis.json already exists; nothing to migrate'],
  };
}

function buildEmptyMigrationResult(dryRun: boolean, legacyPathsRetained: string[]): MigrationResult {
  return {
    dryRun,
    migratedWikis: [],
    copiedFiles: 0,
    verifiedChecksums: 0,
    preservedGitHistory: false,
    legacyPathsRetained,
    warnings: ['no legacy v1 data found to migrate'],
  };
}

async function inspectLegacyHome(home: string): Promise<{
  legacyRegFile: string;
  legacyCollsDir: string;
  legacyMetaDir: string;
  hasLegacyReg: boolean;
  hasLegacyColls: boolean;
  hasLegacyMeta: boolean;
  legacyPathsRetained: string[];
}> {
  const legacyRegFile = path.join(home, 'registry.json');
  const legacyCollsDir = path.join(home, 'collections');
  const legacyMetaDir = path.join(home, 'meta');
  const hasLegacyReg = await pathExists(legacyRegFile);
  const hasLegacyColls = await pathExists(legacyCollsDir);
  const hasLegacyMeta = await pathExists(legacyMetaDir);
  const legacyPathsRetained = [
    ...(hasLegacyReg ? [legacyRegFile] : []),
    ...(hasLegacyColls ? [legacyCollsDir] : []),
    ...(hasLegacyMeta ? [legacyMetaDir] : []),
  ];
  return {
    legacyRegFile,
    legacyCollsDir,
    legacyMetaDir,
    hasLegacyReg,
    hasLegacyColls,
    hasLegacyMeta,
    legacyPathsRetained,
  };
}

async function discoverLegacyGlobalTopics(
  entries: LegacyCollectionEntry[],
  legacyCollsDir: string,
  hasLegacyColls: boolean,
  warnings: string[],
): Promise<Map<string, string>> {
  const globalTopics = new Map<string, string>();
  for (const entry of entries) {
    if (entry.type !== 'global') continue;
    const dir = path.resolve(entry.path || path.join(legacyCollsDir, entry.name));
    if (await isDirectory(dir)) {
      globalTopics.set(entry.name, dir);
    } else {
      warnings.push(`legacy global collection "${entry.name}" directory not found at ${dir}`);
    }
  }
  if (!hasLegacyColls) return globalTopics;

  for (const item of await listDirEntries(legacyCollsDir)) {
    if (item.isDirectory() && !item.name.startsWith('.') && !globalTopics.has(item.name)) {
      globalTopics.set(item.name, path.join(legacyCollsDir, item.name));
    }
  }
  return globalTopics;
}

async function planExternalWikis(
  entries: LegacyCollectionEntry[],
  hasGlobalContent: boolean,
  warnings: string[],
): Promise<ExternalWikiPlan[]> {
  const usedSlugs = new Set<string>(hasGlobalContent ? ['personal'] : []);
  const plans: ExternalWikiPlan[] = [];
  for (const entry of entries) {
    if (entry.type === 'global') continue;
    const absPath = path.resolve(entry.path);
    if (!(await isDirectory(absPath))) {
      warnings.push(`legacy ${entry.type} collection "${entry.name}" not found at ${absPath}; skipped`);
      continue;
    }
    const detectedRoot = (await gitToplevel(absPath)) ?? absPath;
    if (detectedRoot === absPath && !(await pathExists(path.join(absPath, '.git')))) {
      warnings.push(`legacy ${entry.type} collection "${entry.name}" at ${absPath} is not a Git repository`);
    }
    const subPath = normalizeSubPath(path.relative(detectedRoot, absPath));
    const slug = allocateUniqueSlug(entry.name, usedSlugs);
    plans.push({ legacy: entry, slug, repoRoot: detectedRoot, subPath });
  }
  return plans;
}

async function buildMigrationManifest(args: {
  ctx: MigrationContext;
  home: string;
  globalTopics: Map<string, string>;
  externalPlans: ExternalWikiPlan[];
  personalRepoPath: string;
  legacyMetaDir: string;
  hasLegacyMeta: boolean;
}): Promise<{ copyPairs: CopyPair[]; createdMetaDirs: string[] }> {
  const { ctx, home, globalTopics, externalPlans, personalRepoPath, legacyMetaDir, hasLegacyMeta } = args;
  const copyPairs: CopyPair[] = [];
  const createdMetaDirs: string[] = [];

  for (const [topic, srcDir] of Array.from(globalTopics.entries()).sort(([a], [b]) => a.localeCompare(b))) {
    for (const rel of await collectAllFiles(srcDir)) {
      copyPairs.push({
        src: path.join(srcDir, rel),
        dst: path.join(personalRepoPath, topic, rel),
        label: `collections/${topic}/${rel}`,
      });
    }
  }

  if (!hasLegacyMeta) return { copyPairs, createdMetaDirs };

  const personalMetaDir = path.join(home, 'wikis', 'personal', 'meta');
  const externalSlugByLegacyName = new Map(externalPlans.map((p) => [p.legacy.name, p.slug]));

  for (const item of await listDirEntries(legacyMetaDir)) {
    if (item.name === 'META.md' || item.name.startsWith('.')) continue;
    const srcItem = path.join(legacyMetaDir, item.name);
    if (item.isDirectory()) {
      const extSlug = externalSlugByLegacyName.get(item.name);
      const destBase = extSlug ? path.join(home, 'wikis', extSlug, 'meta') : path.join(personalMetaDir, item.name);
      await ctx.assertTargetFree(destBase);
      createdMetaDirs.push(destBase);
      for (const rel of await collectAllFiles(srcItem)) {
        copyPairs.push({
          src: path.join(srcItem, rel),
          dst: path.join(destBase, rel),
          label: `meta/${item.name}/${rel}`,
        });
      }
    } else if (item.isFile()) {
      copyPairs.push({ src: srcItem, dst: path.join(personalMetaDir, item.name), label: `meta/${item.name}` });
    }
  }
  return { copyPairs, createdMetaDirs };
}

async function buildDryRunResult(args: {
  hasGlobalContent: boolean;
  personalRepoPath: string;
  personalManaged: boolean;
  legacyRemoteUrl?: string;
  homeHasGit: boolean;
  externalPlans: ExternalWikiPlan[];
  copyPairs: CopyPair[];
  legacyPathsRetained: string[];
  warnings: string[];
}): Promise<MigrationResult> {
  const {
    hasGlobalContent,
    personalRepoPath,
    personalManaged,
    legacyRemoteUrl,
    homeHasGit,
    externalPlans,
    copyPairs,
    legacyPathsRetained,
    warnings,
  } = args;
  const plannedWikis: WikiEntry[] = [];
  if (hasGlobalContent) {
    plannedWikis.push({
      id: 'planned:personal',
      slug: 'personal',
      title: 'Personal',
      source: {
        kind: legacyRemoteUrl ? 'remote' : 'local',
        ...(legacyRemoteUrl ? { remoteUrl: legacyRemoteUrl } : {}),
      },
      path: personalRepoPath,
      repoRoot: personalRepoPath,
      subPath: '.',
      managed: personalManaged,
      writable: true,
      createdAt: new Date().toISOString(),
    });
  }
  for (const ext of externalPlans) {
    const remoteUrl = await remoteOriginUrl(ext.repoRoot);
    plannedWikis.push({
      id: await computeWikiId(ext.repoRoot, ext.subPath),
      slug: ext.slug,
      source: { kind: remoteUrl ? 'remote' : 'local', ...(remoteUrl ? { remoteUrl } : {}) },
      path: path.resolve(ext.legacy.path),
      repoRoot: ext.repoRoot,
      subPath: ext.subPath,
      managed: false,
      writable: !remoteUrl,
      ...(ext.legacy.audience ? { audience: ext.legacy.audience } : {}),
      createdAt: ext.legacy.createdAt ?? new Date().toISOString(),
    });
  }
  return {
    dryRun: true,
    ...(hasGlobalContent ? { personalRepoPath } : {}),
    migratedWikis: plannedWikis,
    copiedFiles: copyPairs.length,
    verifiedChecksums: 0,
    preservedGitHistory: homeHasGit && hasGlobalContent,
    ...(legacyRemoteUrl ? { preservedRemote: legacyRemoteUrl } : {}),
    legacyPathsRetained,
    warnings,
  };
}

async function executeMigration(args: {
  ctx: MigrationContext;
  home: string;
  forge?: ForgeAdapter;
  runner: CommandRunner;
  hasGlobalContent: boolean;
  globalTopics: Map<string, string>;
  externalPlans: ExternalWikiPlan[];
  personalRepoPath: string;
  personalManaged: boolean;
  homeHasGit: boolean;
  legacyRemoteUrl?: string;
  legacyBranches: string[];
  copyPairs: CopyPair[];
  createdMetaDirs: string[];
  legacyPathsRetained: string[];
  warnings: string[];
}): Promise<MigrationResult> {
  const {
    ctx,
    home,
    forge,
    runner,
    hasGlobalContent,
    globalTopics,
    externalPlans,
    personalRepoPath,
    personalManaged,
    homeHasGit,
    legacyRemoteUrl,
    legacyBranches,
    copyPairs,
    createdMetaDirs,
    legacyPathsRetained,
    warnings,
  } = args;

  await assertSourcesReadable(copyPairs);
  const cleanupPaths: string[] = [];
  let preservedGitHistory = false;

  try {
    if (hasGlobalContent) {
      cleanupPaths.push(personalRepoPath);
      preservedGitHistory = await preparePersonalRepo(
        home,
        personalRepoPath,
        homeHasGit,
        legacyRemoteUrl,
        legacyBranches,
        runner,
      );
    }
    cleanupPaths.push(...createdMetaDirs);

    const copiedEntries: CopiedFile[] = [];
    for (const pair of copyPairs) {
      copiedEntries.push(await ctx.copyFileVerified(pair.src, pair.dst));
    }
    const { copiedFiles, verifiedChecksums } = await ctx.verifyCopies(copiedEntries);
    log.debug(`copied and verified ${verifiedChecksums} file(s) with matching SHA-256 hashes`);

    if (hasGlobalContent) {
      await finalizePersonalRepoGit(home, personalRepoPath, homeHasGit, runner);
      const personalEntries = copiedEntries.filter((c) => c.targetPath.startsWith(personalRepoPath + path.sep));
      await ctx.verifyCopies(personalEntries);
    }

    const migratedWikis = await buildMigratedEntries({
      hasGlobalContent,
      personalRepoPath,
      personalManaged,
      legacyRemoteUrl,
      externalPlans,
      forge,
      runner,
      warnings,
    });

    await ctx.atomicWriteFile(
      path.join(home, 'wikis.json'),
      `${JSON.stringify({ version: 2, wikis: migratedWikis } satisfies WikiRegistry, null, 2)}\n`,
    );
    await migrateConfigFile(ctx, path.join(home, 'config.json'), globalTopics, externalPlans, migratedWikis);

    log.debug(
      `migration complete: ${migratedWikis.length} wiki(s), ${verifiedChecksums} verified file(s), retained ${legacyPathsRetained.length} legacy path(s)`,
    );
    return {
      dryRun: false,
      ...(hasGlobalContent ? { personalRepoPath } : {}),
      migratedWikis,
      copiedFiles,
      verifiedChecksums,
      preservedGitHistory,
      ...(legacyRemoteUrl ? { preservedRemote: legacyRemoteUrl } : {}),
      legacyPathsRetained,
      warnings,
    };
  } catch (err) {
    log.debug(`migration failed, rolling back newly created targets: ${String(err)}`);
    for (const created of cleanupPaths) {
      await fs.rm(created, { recursive: true, force: true }).catch(() => undefined);
    }
    throw err;
  }
}

async function assertSourcesReadable(copyPairs: CopyPair[]): Promise<void> {
  for (const pair of copyPairs) {
    try {
      await fs.access(pair.src);
    } catch (err) {
      throw new MigrationVerificationError(
        `failed to read legacy source file ${pair.src}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}

async function preparePersonalRepo(
  home: string,
  personalRepoPath: string,
  homeHasGit: boolean,
  legacyRemoteUrl: string | undefined,
  legacyBranches: string[],
  runner: CommandRunner,
): Promise<boolean> {
  let preservedGitHistory = false;
  if (homeHasGit) {
    await cloneLegacyGitRepo(home, personalRepoPath, legacyRemoteUrl, legacyBranches, runner);
    preservedGitHistory = true;
  } else {
    await fs.mkdir(personalRepoPath, { recursive: true });
    await initPersonalGitRepo(personalRepoPath, runner);
  }
  await fs.writeFile(
    path.join(personalRepoPath, PROJECT_CONFIG_FILE),
    stringifyYaml({ title: 'Personal', path: '.' }),
    'utf8',
  );
  return preservedGitHistory;
}

async function buildMigratedEntries(args: {
  hasGlobalContent: boolean;
  personalRepoPath: string;
  personalManaged: boolean;
  legacyRemoteUrl?: string;
  externalPlans: ExternalWikiPlan[];
  forge?: ForgeAdapter;
  runner: CommandRunner;
  warnings: string[];
}): Promise<WikiEntry[]> {
  const {
    hasGlobalContent,
    personalRepoPath,
    personalManaged,
    legacyRemoteUrl,
    externalPlans,
    forge,
    runner,
    warnings,
  } = args;
  const migratedWikis: WikiEntry[] = [];

  if (hasGlobalContent) {
    const source = await buildWikiSource(personalRepoPath, legacyRemoteUrl, forge, runner);
    const writable = legacyRemoteUrl ? await checkWikiWritable(source, { forge, runner }) : true;
    migratedWikis.push({
      id: await computeWikiId(personalRepoPath, '.'),
      slug: 'personal',
      title: 'Personal',
      source,
      path: personalRepoPath,
      repoRoot: personalRepoPath,
      subPath: '.',
      managed: personalManaged,
      writable,
      writableCheckedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    });
  }

  for (const ext of externalPlans) {
    const id = await computeWikiId(ext.repoRoot, ext.subPath);
    if (migratedWikis.some((w) => w.id === id)) {
      warnings.push(`duplicate wiki source skipped during migration: ${ext.legacy.name}`);
      continue;
    }
    const remoteUrl = await remoteOriginUrl(ext.repoRoot);
    const source = await buildWikiSource(ext.repoRoot, remoteUrl, forge, runner);
    const writable = await checkWikiWritable(source, { forge, runner });
    migratedWikis.push({
      id,
      slug: ext.slug,
      source,
      path: path.resolve(ext.legacy.path),
      repoRoot: ext.repoRoot,
      subPath: ext.subPath,
      managed: false,
      writable,
      writableCheckedAt: new Date().toISOString(),
      ...(ext.legacy.audience ? { audience: ext.legacy.audience } : {}),
      createdAt: ext.legacy.createdAt ?? new Date().toISOString(),
    });
  }
  return migratedWikis;
}

async function buildWikiSource(
  repoRoot: string,
  remoteUrl: string | undefined,
  forge: ForgeAdapter | undefined,
  runner: CommandRunner,
): Promise<WikiSource> {
  const forgeAdapter = forge ?? (remoteUrl ? tryResolveForge(remoteUrl, runner) : null);
  return {
    kind: remoteUrl ? 'remote' : 'local',
    ...(remoteUrl ? { remoteUrl } : {}),
    ...(forgeAdapter ? { forge: forgeAdapter.kind } : {}),
    ...(remoteUrl ? { defaultBranch: await defaultRemoteBranch(repoRoot) } : {}),
  };
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function isDirectory(target: string): Promise<boolean> {
  try {
    return (await fs.stat(target)).isDirectory();
  } catch {
    return false;
  }
}

async function listDirEntries(dir: string): Promise<import('node:fs').Dirent[]> {
  try {
    const items = await fs.readdir(dir, { withFileTypes: true });
    return items.sort((a, b) => a.name.localeCompare(b.name));
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return [];
    throw err;
  }
}

async function collectAllFiles(root: string, rel = ''): Promise<string[]> {
  const dir = rel ? path.join(root, rel) : root;
  const items = await listDirEntries(dir);
  const out: string[] = [];
  for (const item of items) {
    if (item.name === '.git') continue;
    const childRel = rel ? path.join(rel, item.name) : item.name;
    if (item.isDirectory()) {
      out.push(...(await collectAllFiles(root, childRel)));
    } else if (item.isFile()) {
      out.push(childRel);
    }
  }
  return out;
}

async function readLegacyRegistry(filePath: string): Promise<LegacyRegistryFile> {
  const raw = await fs.readFile(filePath, 'utf8');
  return JSON.parse(raw) as LegacyRegistryFile;
}

function allocateUniqueSlug(raw: string, used: Set<string>): string {
  const base = slugify(raw.replace(/\./g, '-')) || 'wiki';
  let candidate = base;
  let n = 2;
  while (used.has(candidate)) {
    candidate = `${base}-${n}`;
    n += 1;
  }
  used.add(candidate);
  return candidate;
}

async function getOriginUrl(repoDir: string, runner: CommandRunner): Promise<string | undefined> {
  const res = await runner('git', ['config', '--get', 'remote.origin.url'], { cwd: repoDir });
  return res.exitCode === 0 && res.stdout.trim() ? res.stdout.trim() : undefined;
}

async function listLocalBranches(repoDir: string, runner: CommandRunner): Promise<string[]> {
  const res = await runner('git', ['for-each-ref', '--format=%(refname:short)', 'refs/heads'], { cwd: repoDir });
  if (res.exitCode !== 0) return [];
  return res.stdout
    .split(/\r?\n/)
    .map((b) => b.trim())
    .filter(Boolean);
}

async function initPersonalGitRepo(repoDir: string, runner: CommandRunner): Promise<void> {
  const res = await runner('git', ['init', '-b', 'main'], { cwd: repoDir });
  if (res.exitCode !== 0) {
    await runner('git', ['init'], { cwd: repoDir });
    await runner('git', ['symbolic-ref', 'HEAD', 'refs/heads/main'], { cwd: repoDir });
  }
}

async function cloneLegacyGitRepo(
  legacyHome: string,
  destRepo: string,
  legacyRemoteUrl: string | undefined,
  legacyBranches: string[],
  runner: CommandRunner,
): Promise<void> {
  await fs.mkdir(path.dirname(destRepo), { recursive: true });
  const cloneRes = await runner('git', ['clone', '--no-hardlinks', legacyHome, destRepo]);
  if (cloneRes.exitCode !== 0) {
    throw new MigrationVerificationError(
      `failed to clone legacy git history: ${(cloneRes.stderr || cloneRes.stdout).trim()}`,
    );
  }

  const currentBranchRes = await runner('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: destRepo });
  const currentBranch = currentBranchRes.exitCode === 0 ? currentBranchRes.stdout.trim() : '';
  for (const branch of legacyBranches) {
    if (branch === currentBranch) continue;
    const shaRes = await runner('git', ['rev-parse', '--verify', `refs/heads/${branch}`], { cwd: legacyHome });
    if (shaRes.exitCode === 0 && shaRes.stdout.trim()) {
      await runner('git', ['update-ref', `refs/heads/${branch}`, shaRes.stdout.trim()], { cwd: destRepo });
    }
  }

  if (legacyRemoteUrl) {
    await runner('git', ['remote', 'set-url', 'origin', legacyRemoteUrl], { cwd: destRepo });
  } else {
    await runner('git', ['remote', 'remove', 'origin'], { cwd: destRepo });
  }
}

async function finalizePersonalRepoGit(
  legacyHome: string,
  personalRepo: string,
  hadLegacyGit: boolean,
  runner: CommandRunner,
): Promise<void> {
  const nameRes = await runner('git', ['config', 'user.name'], { cwd: personalRepo });
  if (nameRes.exitCode !== 0 || !nameRes.stdout.trim()) {
    await runner('git', ['config', 'user.name', 'diffwiki'], { cwd: personalRepo });
  }
  const emailRes = await runner('git', ['config', 'user.email'], { cwd: personalRepo });
  if (emailRes.exitCode !== 0 || !emailRes.stdout.trim()) {
    await runner('git', ['config', 'user.email', 'diffwiki@localhost'], { cwd: personalRepo });
  }

  if (hadLegacyGit) {
    await runner(
      'git',
      ['rm', '-r', '-f', '--ignore-unmatch', 'collections', 'registry.json', 'config.json', 'plugins.json'],
      { cwd: personalRepo },
    );
    for (const remnant of ['collections', 'registry.json', 'config.json', 'plugins.json']) {
      await fs.rm(path.join(personalRepo, remnant), { recursive: true, force: true }).catch(() => undefined);
    }

    const dirtyRelPaths = await getLegacyDirtyCollectionPaths(legacyHome, runner);
    await runner('git', ['add', '-A'], { cwd: personalRepo });
    for (const rel of dirtyRelPaths) {
      await runner('git', ['reset', '-q', 'HEAD', '--', rel], { cwd: personalRepo });
    }
    const diffCheck = await runner('git', ['diff', '--cached', '--quiet'], { cwd: personalRepo });
    if (diffCheck.exitCode !== 0) {
      await runner('git', ['commit', '-m', 'chore(migrate): consolidate legacy collections into personal wiki'], {
        cwd: personalRepo,
      });
    }
  } else {
    await runner('git', ['add', '-A'], { cwd: personalRepo });
    const diffCheck = await runner('git', ['diff', '--cached', '--quiet'], { cwd: personalRepo });
    if (diffCheck.exitCode !== 0) {
      await runner('git', ['commit', '-m', 'chore(migrate): initialize personal wiki from legacy collections'], {
        cwd: personalRepo,
      });
    }
  }
}

async function getLegacyDirtyCollectionPaths(legacyHome: string, runner: CommandRunner): Promise<string[]> {
  const status = await runner('git', ['status', '--porcelain', '--', 'collections'], { cwd: legacyHome });
  if (status.exitCode !== 0 || !status.stdout.trim()) return [];
  const out: string[] = [];
  for (const line of status.stdout.split(/\r?\n/)) {
    if (line.length < 4) continue;
    const rawPath = line.slice(3).trim().replace(/^"|"$/g, '');
    if (rawPath.startsWith('collections/')) {
      out.push(rawPath.slice('collections/'.length));
    }
  }
  return out;
}

async function migrateConfigFile(
  ctx: MigrationContext,
  configFile: string,
  globalTopics: Map<string, string>,
  externalPlans: Array<{ legacy: LegacyCollectionEntry; slug: string }>,
  migratedWikis: WikiEntry[],
): Promise<void> {
  let raw: Record<string, unknown> = {};
  try {
    raw = JSON.parse(await fs.readFile(configFile, 'utf8')) as Record<string, unknown>;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
  }

  const next: Config = {};
  if (typeof raw.version === 'string') next.version = raw.version;
  if (Array.isArray(raw.appliedMigrations)) next.appliedMigrations = raw.appliedMigrations as Config['appliedMigrations'];
  if (raw.assetChecksums && typeof raw.assetChecksums === 'object') {
    next.assetChecksums = raw.assetChecksums as Config['assetChecksums'];
  }
  if (typeof raw.defaultSearch === 'string') next.defaultSearch = raw.defaultSearch;
  if (typeof raw.editor === 'string') next.editor = raw.editor;
  if (typeof raw.showSystem === 'boolean') next.showSystem = raw.showSystem;
  if (typeof raw.syncUser === 'string') next.syncUser = raw.syncUser;

  const legacyDefault = typeof raw.defaultCollection === 'string' ? raw.defaultCollection : undefined;
  if (typeof raw.defaultWiki === 'string') {
    next.defaultWiki = raw.defaultWiki;
  } else if (legacyDefault) {
    if (globalTopics.has(legacyDefault)) {
      next.defaultWiki = 'personal';
    } else {
      const matched = externalPlans.find((p) => p.legacy.name === legacyDefault);
      if (matched) next.defaultWiki = matched.slug;
    }
  } else if (migratedWikis.some((w) => w.slug === 'personal')) {
    next.defaultWiki = 'personal';
  }

  await ctx.atomicWriteFile(configFile, `${JSON.stringify(next, null, 2)}\n`);
}
