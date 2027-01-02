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
  assertTargetFree,
  atomicWriteFile,
  copyFileVerified,
  copyTreeVerified,
  pathExists,
  sha256File,
  verifyCopies,
  type CopiedFile,
} from '@diffwiki/tsutils/server/fsx';
import {
  MigrationDefinitionError,
  defineMigration as tsDefineMigration,
  defineMigrationContext,
  runMigrations as tsRunMigrations,
  selectPendingMigrations,
  type MigrationBase,
  type MigrationStep,
} from '@diffwiki/tsutils/migrations';
import { compareSemver, maxSemver, parseSemver, type ParsedSemver } from '@diffwiki/tsutils/semver';
import { readConfig, writeConfig } from '../config';
import { HomeVersionTooNewError, LegacyMigrationRequiredError } from '../errors';
import { createLibLogger } from '@diffwiki/tsutils/logx';
import { articleDirsAndColocatedMetaMigration } from './migrations/article-dirs-and-colocated-meta';
import { firstClassWikisMigration } from './migrations/first-class-wikis';
import { resolveHome, wikisRegistryPath } from './paths';
import type { AppliedMigration } from '../types';

// types -----------------------------------------------------------------------

export type { CopiedFile, ParsedSemver };

export interface HomeVersionStatus {
  state: 'fresh' | 'current' | 'migration-required' | 'too-new';
  detectedVersion: string | null;
  targetVersion: string;
  pendingMigrations: string[];
  legacySignals: string[];
}

export interface MigrationContext extends MigrationBase {
  home: string;
  copyFileVerified: typeof copyFileVerified;
  copyTreeVerified: typeof copyTreeVerified;
  verifyCopies: typeof verifyCopies;
  assertTargetFree: typeof assertTargetFree;
  atomicWriteFile: typeof atomicWriteFile;
}

export type Migration = MigrationStep<MigrationContext>;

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

export interface MigrationRunResult {
  home: string;
  dryRun: boolean;
  fromVersion: string | null;
  toVersion: string;
  status: 'up-to-date' | 'planned' | 'migrated';
  steps: AppliedMigration[];
}

// api -------------------------------------------------------------------------

export {
  ChecksumVerificationError,
  MigrationDefinitionError,
  TargetConflictError,
  assertTargetFree,
  compareSemver,
  copyFileVerified,
  copyTreeVerified,
  defineMigrationContext,
  maxSemver,
  parseSemver,
  sha256File,
  verifyCopies,
};

const log = createLibLogger('diffwiki', 'migrate');

/** Diffwiki migration context token built on `@diffwiki/tsutils/migrations`. */
export const diffwikiMigrationContext = defineMigrationContext((home: string, base): MigrationContext => ({
  ...base,
  home,
  copyFileVerified,
  copyTreeVerified,
  verifyCopies,
  assertTargetFree,
  atomicWriteFile,
}));

/** Define a diffwiki migration script with `ctx` inferred from `diffwikiMigrationContext`. */
export function defineMigration(step: Migration): Migration {
  return tsDefineMigration(diffwikiMigrationContext, step);
}

/** Registered built-in client migration scripts. */
export const MIGRATIONS: Migration[] = [
  defineMigration(firstClassWikisMigration),
  defineMigration(articleDirsAndColocatedMetaMigration),
];

/** Default package version of diffwiki-core, read from package.json. */
export const CORE_VERSION: string = readPackageVersion();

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
    return { home, dryRun, fromVersion: null, toVersion: targetVersion, status: 'up-to-date', steps: [] };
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
    return { home, dryRun, fromVersion: startVersion, toVersion: targetVersion, status: 'up-to-date', steps: [] };
  }

  const pipeline = await tsRunMigrations(diffwikiMigrationContext, {
    input: home,
    currentVersion: startVersion,
    targetVersion,
    appliedIds,
    migrations,
    dryRun,
    options: opts.options,
    onStepStart: (step, isDry) => {
      log.debug('running migration step', {
        id: step.id,
        fromVersion: step.fromVersion,
        toVersion: step.toVersion,
        dryRun: isDry,
      });
    },
    onStepApplied: async (record, nextVersion) => {
      const latestConfig = await readConfig(home);
      await writeConfig(
        {
          ...latestConfig,
          version: nextVersion,
          appliedMigrations: [...(latestConfig.appliedMigrations ?? []), record],
        },
        home,
      );
      log.debug('completed migration step', { id: record.id, toVersion: record.toVersion, dryRun: false });
    },
  });

  if (!dryRun && compareSemver(pipeline.finalVersion, targetVersion) < 0) {
    const latestConfig = await readConfig(home);
    await writeConfig({ ...latestConfig, version: targetVersion }, home);
  }

  return {
    home,
    dryRun,
    fromVersion: startVersion,
    toVersion: targetVersion,
    status: dryRun ? 'planned' : 'migrated',
    steps: pipeline.steps,
  };
}

// helpers ---------------------------------------------------------------------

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
        if (ctx.dryRun) return;
        const collectionsRoot = path.join(ctx.home, 'collections');
        if (await pathExists(collectionsRoot)) {
          const copied = await ctx.copyTreeVerified(collectionsRoot, path.join(ctx.home, 'migrated', 'collections'));
          await ctx.verifyCopies(copied);
        }
        await ctx.atomicWriteFile(path.join(ctx.home, 'migrated', `${id}.txt`), `${id}:${ctx.toVersion}\n`);
      },
    }),
  ];
}

function readPackageVersion(): string {
  try {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    for (const candidate of [
      path.join(dir, '..', '..', 'package.json'),
      path.join(dir, '..', 'package.json'),
      path.join(dir, 'package.json'),
    ]) {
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
  if (await pathExists(wikisRegistryPath(home))) {
    return [];
  }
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
