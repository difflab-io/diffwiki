/**
 * Diffwiki home version tracking and migration pipeline backed by
 * `~/.diffwiki/config.json`.
 *
 * Generic SemVer comparison, filesystem copy/verification, and migration
 * pipeline primitives live in `@diffwiki/tsutils`. This module owns only
 * diffwiki's home-state detection, context wiring, and `config.json` persistence.
 *
 * @module
 */

import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ChecksumVerificationError,
  TargetConflictError,
  assertTargetFree as tsAssertTargetFree,
  atomicWriteFile,
  copyFileVerified as tsCopyFileVerified,
  copyTreeVerified as tsCopyTreeVerified,
  pathExists,
  sha256File,
  verifyCopies as tsVerifyCopies,
  type CopiedFile,
} from '@diffwiki/tsutils/fsx';
import {
  MigrationDefinitionError,
  defineMigration as tsDefineMigration,
  defineMigrationContext,
  runMigrationPipeline,
  selectPendingMigrations,
  type MigrationContextBase,
  type MigrationStep,
} from '@diffwiki/tsutils/migrations';
import {
  compareSemver as tsCompareSemver,
  maxSemver as tsMaxSemver,
  parseSemver,
  type ParsedSemver,
} from '@diffwiki/tsutils/semver';
import { readConfig, writeConfig } from './config';
import {
  HomeVersionTooNewError,
  LegacyMigrationRequiredError,
  MigrationConflictError,
  MigrationVerificationError,
} from './errors';
import { getLogger } from './logger';
import { resolveHome } from './paths';
import type { AppliedMigration } from './types';

// types -----------------------------------------------------------------------

export type { CopiedFile, ParsedSemver };

export interface HomeVersionStatus {
  state: 'fresh' | 'current' | 'migration-required' | 'too-new';
  detectedVersion: string | null;
  targetVersion: string;
  pendingMigrations: string[];
  legacySignals: string[];
}

export interface DiffwikiMigrationState {
  home: string;
}

export interface DiffwikiMigrationHelpers {
  home: string;
  copyFileVerified(sourcePath: string, targetPath: string): Promise<CopiedFile>;
  copyTreeVerified(sourceDir: string, targetDir: string): Promise<CopiedFile[]>;
  verifyCopies(files: CopiedFile[]): Promise<{ copiedFiles: number; verifiedChecksums: number }>;
  assertTargetFree(targetPath: string): Promise<void>;
  atomicWriteFile(targetPath: string, content: string): Promise<void>;
}

export type MigrationContext = MigrationContextBase<DiffwikiMigrationState> & DiffwikiMigrationHelpers;

export interface MigrationOutcome {
  summary?: string;
  copiedFiles?: number;
  verifiedChecksums?: number;
  legacyPathsRetained?: string[];
  warnings?: string[];
  details?: Record<string, unknown>;
}

export type Migration = MigrationStep<MigrationContext, MigrationOutcome>;

export interface DetectHomeVersionOptions {
  home?: string;
  targetVersion?: string;
  migrations?: Migration[];
}

export interface RunMigrationsOptions {
  home?: string;
  dryRun?: boolean;
  targetVersion?: string;
  migrations?: Migration[];
  options?: Record<string, unknown>;
}

export interface MigrationStepReport extends AppliedMigration {
  warnings: string[];
  details?: Record<string, unknown>;
}

export interface MigrationRunResult {
  home: string;
  dryRun: boolean;
  fromVersion: string | null;
  toVersion: string;
  status: 'up-to-date' | 'planned' | 'migrated';
  steps: MigrationStepReport[];
  copiedFiles: number;
  verifiedChecksums: number;
  legacyPathsRetained: string[];
  warnings: string[];
}

// api -------------------------------------------------------------------------

export { defineMigrationContext, parseSemver, sha256File };

const log = getLogger('migrate');

/** Registered built-in client migration scripts (DIFF-406 appends its script here). */
export const MIGRATIONS: Migration[] = [];

/** Default package version of diffwiki-core, read from package.json. */
export const CORE_VERSION: string = readPackageVersion();

/** Diffwiki migration context factory built on `@diffwiki/tsutils/migrations`. */
export const diffwikiMigrationContext = defineMigrationContext<DiffwikiMigrationState, DiffwikiMigrationHelpers>(
  (base) => ({
    home: base.state.home,
    copyFileVerified,
    copyTreeVerified,
    verifyCopies,
    assertTargetFree,
    atomicWriteFile,
  }),
);

/** Compare two SemVer strings, throwing MigrationConflictError on invalid input. */
export function compareSemver(a: string, b: string): number {
  try {
    return tsCompareSemver(a, b);
  } catch (err) {
    throw new MigrationConflictError((err as Error).message);
  }
}

/** Return the highest SemVer among the supplied strings. */
export function maxSemver(first: string, ...rest: string[]): string {
  try {
    return tsMaxSemver(first, ...rest);
  } catch (err) {
    throw new MigrationConflictError((err as Error).message);
  }
}

/** Define and validate a diffwiki migration script (with optional rollback). */
export function defineMigration(migration: Migration): Migration {
  try {
    return tsDefineMigration(migration);
  } catch (err) {
    if (err instanceof MigrationDefinitionError) {
      throw new MigrationConflictError(err.message);
    }
    throw err;
  }
}

/**
 * Resolve the effective target version for this runtime:
 * `maxSemver(cliVersion, ...migrations.map(m => m.toVersion))`, honoring
 * `DIFFWIKI_TARGET_VERSION` when explicitly set (tests / local dev).
 */
export function resolveTargetVersion(
  cliVersion?: string,
  migrations: readonly Migration[] = getActiveMigrations(),
): string {
  const envOverride = process.env.DIFFWIKI_TARGET_VERSION;
  const base = envOverride && parseSemver(envOverride) ? envOverride : (cliVersion ?? CORE_VERSION);
  return maxSemver(base, ...migrations.map((m) => m.toVersion));
}

/** Copy one file without modifying the source and verify byte count + SHA-256 immediately. */
export async function copyFileVerified(sourcePath: string, targetPath: string): Promise<CopiedFile> {
  try {
    return await tsCopyFileVerified(sourcePath, targetPath);
  } catch (err) {
    if (err instanceof ChecksumVerificationError) {
      throw new MigrationVerificationError(err.message, err.mismatches);
    }
    throw err;
  }
}

/** Recursively copy a directory tree (including dotfiles) and record checksums for every file. */
export async function copyTreeVerified(sourceDir: string, targetDir: string): Promise<CopiedFile[]> {
  try {
    return await tsCopyTreeVerified(sourceDir, targetDir);
  } catch (err) {
    if (err instanceof ChecksumVerificationError) {
      throw new MigrationVerificationError(err.message, err.mismatches);
    }
    throw err;
  }
}

/** Re-read every copied destination file and throw MigrationVerificationError on any mismatch. */
export async function verifyCopies(
  files: readonly CopiedFile[],
): Promise<{ copiedFiles: number; verifiedChecksums: number }> {
  try {
    return await tsVerifyCopies(files);
  } catch (err) {
    if (err instanceof ChecksumVerificationError) {
      throw new MigrationVerificationError(err.message, err.mismatches);
    }
    throw err;
  }
}

/** Throw MigrationConflictError if `targetPath` exists and is a file or non-empty directory. */
export async function assertTargetFree(targetPath: string): Promise<void> {
  try {
    await tsAssertTargetFree(targetPath);
  } catch (err) {
    if (err instanceof TargetConflictError) {
      throw new MigrationConflictError(err.message);
    }
    throw err;
  }
}

/** Inspect on-disk `config.json` version and legacy signals without mutating disk. */
export async function detectHomeVersionStatus(opts: DetectHomeVersionOptions = {}): Promise<HomeVersionStatus> {
  const home = opts.home ?? resolveHome();
  const migrations = opts.migrations ?? getActiveMigrations();
  const targetVersion = opts.targetVersion ?? resolveTargetVersion(undefined, migrations);
  const config = await readConfig(home);
  const appliedIds = new Set((config.appliedMigrations ?? []).map((m) => m.id));
  const legacySignals = await detectLegacySignals(home);

  let detectedVersion: string | null = null;
  if (typeof config.version === 'string' && parseSemver(config.version)) {
    detectedVersion = config.version;
  } else if (legacySignals.length > 0) {
    detectedVersion = '0.0.0';
  }

  if (detectedVersion === null) {
    return { state: 'fresh', detectedVersion: null, targetVersion, pendingMigrations: [], legacySignals };
  }
  if (compareSemver(detectedVersion, targetVersion) > 0) {
    return { state: 'too-new', detectedVersion, targetVersion, pendingMigrations: [], legacySignals };
  }

  const pending = selectPendingMigrations(detectedVersion, targetVersion, appliedIds, migrations);
  return {
    state: pending.length > 0 ? 'migration-required' : 'current',
    detectedVersion,
    targetVersion,
    pendingMigrations: pending.map((m) => m.id),
    legacySignals,
  };
}

/** Startup guard: reject homes that need migration or are newer than the running CLI. */
export async function assertHomeCurrent(opts: DetectHomeVersionOptions = {}): Promise<HomeVersionStatus> {
  const status = await detectHomeVersionStatus(opts);
  if (status.state === 'migration-required') {
    throw new LegacyMigrationRequiredError(
      status.detectedVersion ?? '0.0.0',
      status.targetVersion,
      status.pendingMigrations,
    );
  }
  if (status.state === 'too-new') {
    throw new HomeVersionTooNewError(status.detectedVersion ?? 'unknown', status.targetVersion);
  }
  return status;
}

/** Execute all pending migration scripts in ascending SemVer order. */
export async function runMigrations(opts: RunMigrationsOptions = {}): Promise<MigrationRunResult> {
  const home = opts.home ?? resolveHome();
  const dryRun = Boolean(opts.dryRun);
  const migrations = opts.migrations ?? getActiveMigrations();
  const targetVersion = opts.targetVersion ?? resolveTargetVersion(undefined, migrations);
  for (const m of migrations) defineMigration(m);

  const status = await detectHomeVersionStatus({ home, targetVersion, migrations });
  log.debug('migration status detected', {
    home,
    dryRun,
    state: status.state,
    detectedVersion: status.detectedVersion,
    targetVersion: status.targetVersion,
    pendingMigrations: status.pendingMigrations,
  });

  if (status.state === 'too-new') {
    throw new HomeVersionTooNewError(status.detectedVersion ?? 'unknown', status.targetVersion);
  }
  if (status.state === 'fresh') {
    if (!dryRun) {
      const config = await readConfig(home);
      await writeConfig({ ...config, version: targetVersion }, home);
    }
    return emptyRunResult(home, dryRun, null, targetVersion);
  }

  const startVersion = status.detectedVersion ?? '0.0.0';
  const config = await readConfig(home);
  const appliedIds = new Set((config.appliedMigrations ?? []).map((a) => a.id));
  const pending = selectPendingMigrations(startVersion, targetVersion, appliedIds, migrations);

  if (pending.length === 0) {
    if (!dryRun && config.version !== targetVersion) {
      await writeConfig({ ...config, version: targetVersion }, home);
      log.debug('advanced config.json version without pending migrations', {
        home,
        fromVersion: startVersion,
        toVersion: targetVersion,
      });
    }
    return emptyRunResult(home, dryRun, startVersion, targetVersion);
  }

  const pipeline = await runMigrationPipeline({
    currentVersion: startVersion,
    targetVersion,
    appliedIds,
    migrations,
    state: { home },
    dryRun,
    options: opts.options,
    contextFactory: diffwikiMigrationContext,
    onStepStart: (step, isDry) => {
      log.debug('running migration step', {
        id: step.id,
        fromVersion: step.fromVersion,
        toVersion: step.toVersion,
        dryRun: isDry,
      });
    },
    onStepApplied: async (step, outcome, nextVersion) => {
      const record = toAppliedRecord(step, outcome ?? {}, new Date().toISOString());
      const latestConfig = await readConfig(home);
      await writeConfig(
        {
          ...latestConfig,
          version: nextVersion,
          appliedMigrations: [...(latestConfig.appliedMigrations ?? []), record],
        },
        home,
      );
      log.debug('completed migration step', {
        id: step.id,
        toVersion: step.toVersion,
        copiedFiles: outcome?.copiedFiles ?? 0,
        verifiedChecksums: outcome?.verifiedChecksums ?? 0,
        dryRun: false,
      });
    },
  });

  if (!dryRun && compareSemver(pipeline.finalVersion, targetVersion) < 0) {
    const latestConfig = await readConfig(home);
    await writeConfig({ ...latestConfig, version: targetVersion }, home);
  }

  return buildRunResult(home, dryRun, startVersion, targetVersion, pipeline.steps);
}

// helpers ---------------------------------------------------------------------

function emptyRunResult(
  home: string,
  dryRun: boolean,
  fromVersion: string | null,
  toVersion: string,
): MigrationRunResult {
  return {
    home,
    dryRun,
    fromVersion,
    toVersion,
    status: 'up-to-date',
    steps: [],
    copiedFiles: 0,
    verifiedChecksums: 0,
    legacyPathsRetained: [],
    warnings: [],
  };
}

function toAppliedRecord(
  step: Pick<Migration, 'id' | 'fromVersion' | 'toVersion'>,
  outcome: MigrationOutcome,
  appliedAt: string,
): AppliedMigration {
  return {
    id: step.id,
    fromVersion: step.fromVersion,
    toVersion: step.toVersion,
    appliedAt,
    ...(outcome.summary ? { summary: outcome.summary } : {}),
    ...(outcome.copiedFiles !== undefined ? { copiedFiles: outcome.copiedFiles } : {}),
    ...(outcome.verifiedChecksums !== undefined ? { verifiedChecksums: outcome.verifiedChecksums } : {}),
    ...(outcome.legacyPathsRetained?.length ? { legacyPathsRetained: outcome.legacyPathsRetained } : {}),
  };
}

function buildRunResult(
  home: string,
  dryRun: boolean,
  fromVersion: string,
  toVersion: string,
  executed: ReadonlyArray<{
    id: string;
    fromVersion: string;
    toVersion: string;
    appliedAt: string;
    outcome?: MigrationOutcome;
  }>,
): MigrationRunResult {
  const steps: MigrationStepReport[] = [];
  const legacyPathsRetained: string[] = [];
  const warnings: string[] = [];
  let copiedFiles = 0;
  let verifiedChecksums = 0;

  for (const item of executed) {
    const outcome = item.outcome ?? {};
    copiedFiles += outcome.copiedFiles ?? 0;
    verifiedChecksums += outcome.verifiedChecksums ?? 0;
    if (outcome.legacyPathsRetained) legacyPathsRetained.push(...outcome.legacyPathsRetained);
    if (outcome.warnings) warnings.push(...outcome.warnings);
    steps.push({
      ...toAppliedRecord(item, outcome, item.appliedAt),
      warnings: outcome.warnings ?? [],
      ...(outcome.details ? { details: outcome.details } : {}),
    });
  }

  return {
    home,
    dryRun,
    fromVersion,
    toVersion,
    status: dryRun ? 'planned' : 'migrated',
    steps,
    copiedFiles,
    verifiedChecksums,
    legacyPathsRetained: [...new Set(legacyPathsRetained)],
    warnings,
  };
}

/**
 * Return built-in migrations plus any explicit test migration injected via
 * `DIFFWIKI_TEST_MIGRATION_SPEC="id:fromVersion:toVersion"` (used by subprocess
 * CLI and Playwright E2E tests before DIFF-406 registers the first built-in script).
 */
function getActiveMigrations(): Migration[] {
  const raw = process.env.DIFFWIKI_TEST_MIGRATION_SPEC;
  if (!raw || !raw.trim()) return MIGRATIONS;
  const parts = raw.split(':').map((s) => s.trim());
  if (parts.length !== 3) return MIGRATIONS;
  const [id, fromVersion, toVersion] = parts;
  if (!id || !parseSemver(fromVersion) || !parseSemver(toVersion)) return MIGRATIONS;
  return [
    ...MIGRATIONS,
    defineMigration({
      id,
      fromVersion,
      toVersion,
      description: `Test migration (${fromVersion} -> ${toVersion})`,
      async apply(ctx) {
        const markerPath = path.join(ctx.home, 'migrated', `${id}.txt`);
        if (ctx.dryRun) {
          return { summary: `would apply ${id} (${ctx.fromVersion} -> ${ctx.toVersion})` };
        }
        const collectionsRoot = path.join(ctx.home, 'collections');
        let copiedFiles = 0;
        let verifiedChecksums = 0;
        const legacyPathsRetained: string[] = [];
        if (await pathExists(collectionsRoot)) {
          const copied = await ctx.copyTreeVerified(collectionsRoot, path.join(ctx.home, 'migrated', 'collections'));
          const verified = await ctx.verifyCopies(copied);
          copiedFiles = verified.copiedFiles;
          verifiedChecksums = verified.verifiedChecksums;
          legacyPathsRetained.push(collectionsRoot);
        }
        await ctx.atomicWriteFile(markerPath, `${id}:${ctx.toVersion}\n`);
        return {
          summary: `applied ${id} (${ctx.fromVersion} -> ${ctx.toVersion})`,
          copiedFiles,
          verifiedChecksums,
          legacyPathsRetained,
        };
      },
    }),
  ];
}

function readPackageVersion(): string {
  try {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    for (const candidate of [path.join(dir, '..', 'package.json'), path.join(dir, 'package.json')]) {
      try {
        const parsed = JSON.parse(readFileSync(candidate, 'utf8')) as { version?: string };
        if (typeof parsed.version === 'string' && parseSemver(parsed.version)) {
          return parsed.version;
        }
      } catch {
        /* try next */
      }
    }
  } catch {
    /* fallback below */
  }
  return '0.0.0';
}

async function detectLegacySignals(home: string): Promise<string[]> {
  const signals: string[] = [];
  if (await pathExists(path.join(home, 'registry.json'))) {
    signals.push('registry.json');
  }
  const collsDir = path.join(home, 'collections');
  try {
    const entries = await fs.readdir(collsDir);
    if (entries.length > 0) signals.push('collections/');
  } catch {
    /* absent */
  }
  return signals;
}
