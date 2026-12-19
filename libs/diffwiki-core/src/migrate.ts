/**
 * One-way SemVer migration script pipeline backed by `~/.diffwiki/config.json`.
 *
 * Migrations are plain client upgrade scripts registered with `defineMigration`.
 * Not every migration needs a schema change. Layout migrations can opt into the
 * copy-only SHA-256 verification and atomic cutover helpers on `MigrationContext`.
 *
 * @module
 */

import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomicWriteFile, readConfig, writeConfig } from './config';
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

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: Array<string | number>;
}

export interface HomeVersionStatus {
  state: 'fresh' | 'current' | 'migration-required' | 'too-new';
  detectedVersion: string | null;
  targetVersion: string;
  pendingMigrations: string[];
  legacySignals: string[];
}

export interface CopiedFile {
  sourcePath: string;
  targetPath: string;
  bytes: number;
  sha256: string;
}

export interface MigrationContext {
  home: string;
  dryRun: boolean;
  fromVersion: string;
  toVersion: string;
  options?: Record<string, unknown>;
  copyFileVerified(sourcePath: string, targetPath: string): Promise<CopiedFile>;
  copyTreeVerified(sourceDir: string, targetDir: string): Promise<CopiedFile[]>;
  verifyCopies(files: CopiedFile[]): Promise<{ copiedFiles: number; verifiedChecksums: number }>;
  assertTargetFree(targetPath: string): Promise<void>;
  atomicWriteFile(targetPath: string, content: string): Promise<void>;
}

export interface MigrationOutcome {
  summary?: string;
  copiedFiles?: number;
  verifiedChecksums?: number;
  legacyPathsRetained?: string[];
  warnings?: string[];
  details?: Record<string, unknown>;
}

export interface Migration {
  id: string;
  fromVersion: string;
  toVersion: string;
  description?: string;
  apply(ctx: MigrationContext): Promise<MigrationOutcome | void>;
}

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

const log = getLogger('migrate');

/** Registered built-in client migration scripts (DIFF-406 appends its script here). */
export const MIGRATIONS: Migration[] = [];

/** Default package version of diffwiki-core, read from package.json. */
export const CORE_VERSION: string = readPackageVersion();

/** Parse a SemVer string (e.g. "0.22.0" or "0.23.0-rc.1"), or return null when invalid. */
export function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = raw.trim().replace(/^v/, '');
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(cleaned);
  if (!match) return null;
  const prerelease = match[4] ? match[4].split('.').map((part) => (/^\d+$/.test(part) ? Number(part) : part)) : [];
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease,
  };
}

/** Compare two SemVer strings: negative if a < b, 0 if equal, positive if a > b. */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) {
    throw new MigrationConflictError(`invalid SemVer comparison: "${a}" vs "${b}"`);
  }
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;
  const aPre = pa.prerelease;
  const bPre = pb.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;
  const len = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < len; i++) {
    if (i >= aPre.length) return -1;
    if (i >= bPre.length) return 1;
    const x = aPre[i];
    const y = bPre[i];
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return x - y;
    if (typeof x === 'number') return -1;
    if (typeof y === 'number') return 1;
    return x.localeCompare(y);
  }
  return 0;
}

/** Return the highest SemVer among the supplied strings. */
export function maxSemver(first: string, ...rest: string[]): string {
  let max = first;
  for (const candidate of rest) {
    if (compareSemver(candidate, max) > 0) max = candidate;
  }
  return max;
}

/** Define and validate a one-way versioned migration script. */
export function defineMigration(migration: Migration): Migration {
  if (!migration.id || !migration.id.trim()) {
    throw new MigrationConflictError('migration id must be a non-empty string');
  }
  if (!parseSemver(migration.fromVersion)) {
    throw new MigrationConflictError(`migration "${migration.id}" has invalid fromVersion "${migration.fromVersion}"`);
  }
  if (!parseSemver(migration.toVersion)) {
    throw new MigrationConflictError(`migration "${migration.id}" has invalid toVersion "${migration.toVersion}"`);
  }
  if (compareSemver(migration.toVersion, migration.fromVersion) <= 0) {
    throw new MigrationConflictError(
      `migration "${migration.id}" must advance version (fromVersion=${migration.fromVersion}, toVersion=${migration.toVersion})`,
    );
  }
  return migration;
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

/** Compute byte length and SHA-256 hex digest for a file. */
export async function sha256File(filePath: string): Promise<{ bytes: number; sha256: string }> {
  const buf = await fs.readFile(filePath);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  return { bytes: buf.byteLength, sha256 };
}

/** Copy one file without modifying the source and verify byte count + SHA-256 immediately. */
export async function copyFileVerified(sourcePath: string, targetPath: string): Promise<CopiedFile> {
  const srcHash = await sha256File(sourcePath);
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.copyFile(sourcePath, targetPath);
  const dstHash = await sha256File(targetPath);
  if (srcHash.bytes !== dstHash.bytes || srcHash.sha256 !== dstHash.sha256) {
    throw new MigrationVerificationError(`checksum mismatch copying ${sourcePath} -> ${targetPath}`, [
      `${targetPath}: expected ${srcHash.bytes}B/${srcHash.sha256}, got ${dstHash.bytes}B/${dstHash.sha256}`,
    ]);
  }
  return { sourcePath, targetPath, bytes: srcHash.bytes, sha256: srcHash.sha256 };
}

/** Recursively copy a directory tree (including dotfiles) and record checksums for every file. */
export async function copyTreeVerified(sourceDir: string, targetDir: string): Promise<CopiedFile[]> {
  const copied: CopiedFile[] = [];
  await walkCopy(sourceDir, targetDir, copied);
  return copied;
}

/** Re-read every copied destination file and throw MigrationVerificationError on any mismatch. */
export async function verifyCopies(
  files: readonly CopiedFile[],
): Promise<{ copiedFiles: number; verifiedChecksums: number }> {
  const mismatches: string[] = [];
  for (const entry of files) {
    try {
      const actual = await sha256File(entry.targetPath);
      if (actual.bytes !== entry.bytes || actual.sha256 !== entry.sha256) {
        mismatches.push(
          `${entry.targetPath}: expected ${entry.bytes}B/${entry.sha256}, got ${actual.bytes}B/${actual.sha256}`,
        );
      }
    } catch (err) {
      mismatches.push(`${entry.targetPath}: unreadable (${(err as Error).message})`);
    }
  }
  if (mismatches.length > 0) {
    throw new MigrationVerificationError(`${mismatches.length} copied file(s) failed SHA-256 verification`, mismatches);
  }
  return { copiedFiles: files.length, verifiedChecksums: files.length };
}

/** Throw MigrationConflictError if `targetPath` exists and is a file or non-empty directory. */
export async function assertTargetFree(targetPath: string): Promise<void> {
  try {
    const stat = await fs.stat(targetPath);
    if (stat.isDirectory()) {
      const entries = await fs.readdir(targetPath);
      if (entries.length === 0) return;
      throw new MigrationConflictError(`target directory already exists and is not empty: ${targetPath}`);
    }
    throw new MigrationConflictError(`target path already exists: ${targetPath}`);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return;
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
    return {
      state: 'fresh',
      detectedVersion: null,
      targetVersion,
      pendingMigrations: [],
      legacySignals,
    };
  }

  if (compareSemver(detectedVersion, targetVersion) > 0) {
    return {
      state: 'too-new',
      detectedVersion,
      targetVersion,
      pendingMigrations: [],
      legacySignals,
    };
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

/** Execute all pending one-way migration scripts in ascending SemVer order. */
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
    return {
      home,
      dryRun,
      fromVersion: null,
      toVersion: targetVersion,
      status: 'up-to-date',
      steps: [],
      copiedFiles: 0,
      verifiedChecksums: 0,
      legacyPathsRetained: [],
      warnings: [],
    };
  }

  const startVersion = status.detectedVersion ?? '0.0.0';
  const config = await readConfig(home);
  const applied = [...(config.appliedMigrations ?? [])];
  const appliedIds = new Set(applied.map((a) => a.id));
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
    return {
      home,
      dryRun,
      fromVersion: startVersion,
      toVersion: targetVersion,
      status: 'up-to-date',
      steps: [],
      copiedFiles: 0,
      verifiedChecksums: 0,
      legacyPathsRetained: [],
      warnings: [],
    };
  }

  const steps: MigrationStepReport[] = [];
  const legacyPathsRetained: string[] = [];
  const warnings: string[] = [];
  let copiedFiles = 0;
  let verifiedChecksums = 0;
  let currentVersion = startVersion;

  for (const step of pending) {
    log.debug('running migration step', {
      id: step.id,
      fromVersion: step.fromVersion,
      toVersion: step.toVersion,
      dryRun,
    });
    const ctx: MigrationContext = {
      home,
      dryRun,
      fromVersion: currentVersion,
      toVersion: step.toVersion,
      options: opts.options,
      copyFileVerified,
      copyTreeVerified,
      verifyCopies,
      assertTargetFree,
      atomicWriteFile,
    };

    const outcome = (await step.apply(ctx)) ?? {};
    const record: AppliedMigration = {
      id: step.id,
      fromVersion: step.fromVersion,
      toVersion: step.toVersion,
      appliedAt: new Date().toISOString(),
      ...(outcome.summary ? { summary: outcome.summary } : {}),
      ...(outcome.copiedFiles !== undefined ? { copiedFiles: outcome.copiedFiles } : {}),
      ...(outcome.verifiedChecksums !== undefined ? { verifiedChecksums: outcome.verifiedChecksums } : {}),
      ...(outcome.legacyPathsRetained?.length ? { legacyPathsRetained: outcome.legacyPathsRetained } : {}),
    };

    if (!dryRun) {
      const latestConfig = await readConfig(home);
      const nextApplied = [...(latestConfig.appliedMigrations ?? []), record];
      const nextVersion = maxSemver(currentVersion, step.toVersion);
      await writeConfig(
        {
          ...latestConfig,
          version: nextVersion,
          appliedMigrations: nextApplied,
        },
        home,
      );
      currentVersion = nextVersion;
    } else {
      currentVersion = maxSemver(currentVersion, step.toVersion);
    }

    copiedFiles += outcome.copiedFiles ?? 0;
    verifiedChecksums += outcome.verifiedChecksums ?? 0;
    if (outcome.legacyPathsRetained) legacyPathsRetained.push(...outcome.legacyPathsRetained);
    if (outcome.warnings) warnings.push(...outcome.warnings);
    steps.push({
      ...record,
      warnings: outcome.warnings ?? [],
      ...(outcome.details ? { details: outcome.details } : {}),
    });
    log.debug('completed migration step', {
      id: step.id,
      toVersion: step.toVersion,
      copiedFiles: outcome.copiedFiles ?? 0,
      verifiedChecksums: outcome.verifiedChecksums ?? 0,
      dryRun,
    });
  }

  if (!dryRun && compareSemver(currentVersion, targetVersion) < 0) {
    const latestConfig = await readConfig(home);
    await writeConfig({ ...latestConfig, version: targetVersion }, home);
  }

  return {
    home,
    dryRun,
    fromVersion: startVersion,
    toVersion: targetVersion,
    status: dryRun ? 'planned' : 'migrated',
    steps,
    copiedFiles,
    verifiedChecksums,
    legacyPathsRetained: [...new Set(legacyPathsRetained)],
    warnings,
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

function selectPendingMigrations(
  currentVersion: string,
  targetVersion: string,
  appliedIds: ReadonlySet<string>,
  migrations: readonly Migration[],
): Migration[] {
  return migrations
    .map((m, index) => ({ m, index }))
    .filter(({ m }) => {
      if (appliedIds.has(m.id)) return false;
      return (
        compareSemver(currentVersion, m.fromVersion) >= 0 &&
        compareSemver(currentVersion, m.toVersion) < 0 &&
        compareSemver(m.toVersion, targetVersion) <= 0
      );
    })
    .sort((a, b) => compareSemver(a.m.toVersion, b.m.toVersion) || a.index - b.index)
    .map(({ m }) => m);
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

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function walkCopy(sourceDir: string, targetDir: string, out: CopiedFile[]): Promise<void> {
  await fs.mkdir(targetDir, { recursive: true });
  const entries = await fs.readdir(sourceDir, { withFileTypes: true });
  for (const entry of entries) {
    const src = path.join(sourceDir, entry.name);
    const dst = path.join(targetDir, entry.name);
    if (entry.isDirectory()) {
      await walkCopy(src, dst, out);
    } else if (entry.isFile()) {
      out.push(await copyFileVerified(src, dst));
    }
  }
}
