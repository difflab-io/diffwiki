/**
 * Generic SemVer-keyed migration pipeline primitives.
 *
 * A migration step's `apply(ctx)` resolves on success or throws on failure.
 * Keeps version selection, context construction, sequential execution, and
 * optional rollback hooks decoupled from domain-specific storage details.
 *
 * @module
 */

import { compareSemver, maxSemver, parseSemver } from './semver';

// types -----------------------------------------------------------------------

export interface MigrationContextBase<TState = unknown> {
  state: TState;
  dryRun: boolean;
  fromVersion: string;
  toVersion: string;
  options?: Record<string, unknown>;
}

export interface MigrationContextFactory<TState, TExtra extends object = Record<string, never>> {
  build(base: MigrationContextBase<TState>): MigrationContextBase<TState> & TExtra;
}

export interface MigrationStep<TCtx> {
  id: string;
  fromVersion: string;
  toVersion: string;
  description?: string;
  apply(ctx: TCtx): Promise<void> | void;
  rollback?(ctx: TCtx, error: unknown): Promise<void> | void;
}

export interface AppliedMigrationStep {
  id: string;
  fromVersion: string;
  toVersion: string;
  appliedAt: string;
}

export interface RunMigrationPipelineOptions<TState, TExtra extends object> {
  currentVersion: string;
  targetVersion: string;
  appliedIds: ReadonlySet<string>;
  migrations: readonly MigrationStep<MigrationContextBase<TState> & TExtra>[];
  state: TState;
  dryRun?: boolean;
  options?: Record<string, unknown>;
  contextFactory: MigrationContextFactory<TState, TExtra>;
  onStepStart?: (step: MigrationStep<MigrationContextBase<TState> & TExtra>, dryRun: boolean) => void;
  onStepApplied?: (step: AppliedMigrationStep, nextVersion: string) => Promise<void> | void;
}

export interface MigrationPipelineResult {
  fromVersion: string;
  finalVersion: string;
  steps: AppliedMigrationStep[];
}

export class MigrationDefinitionError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = 'MigrationDefinitionError';
  }
}

// api -------------------------------------------------------------------------

/**
 * Define a typed migration context factory that enriches generic migration
 * metadata (`state`, `dryRun`, `fromVersion`, `toVersion`) with domain helpers.
 */
export function defineMigrationContext<TState, TExtra extends object = Record<string, never>>(
  extend: (base: MigrationContextBase<TState>) => TExtra,
): MigrationContextFactory<TState, TExtra> {
  return {
    build(base: MigrationContextBase<TState>): MigrationContextBase<TState> & TExtra {
      return { ...base, ...extend(base) };
    },
  };
}

/** Define and validate a SemVer-keyed migration step (with optional rollback). */
export function defineMigration<TCtx>(migration: MigrationStep<TCtx>): MigrationStep<TCtx> {
  if (!migration.id || !migration.id.trim()) {
    throw new MigrationDefinitionError('migration id must be a non-empty string');
  }
  if (!parseSemver(migration.fromVersion)) {
    throw new MigrationDefinitionError(
      `migration "${migration.id}" has invalid fromVersion "${migration.fromVersion}"`,
    );
  }
  if (!parseSemver(migration.toVersion)) {
    throw new MigrationDefinitionError(`migration "${migration.id}" has invalid toVersion "${migration.toVersion}"`);
  }
  if (compareSemver(migration.toVersion, migration.fromVersion) <= 0) {
    throw new MigrationDefinitionError(
      `migration "${migration.id}" must advance version (fromVersion=${migration.fromVersion}, toVersion=${migration.toVersion})`,
    );
  }
  return migration;
}

/**
 * Select unapplied migrations where `fromVersion <= currentVersion < toVersion <= targetVersion`,
 * ordered by ascending `toVersion` (preserving declaration order on ties).
 */
export function selectPendingMigrations<TCtx>(
  currentVersion: string,
  targetVersion: string,
  appliedIds: ReadonlySet<string>,
  migrations: readonly MigrationStep<TCtx>[],
): MigrationStep<TCtx>[] {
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

/**
 * Execute all pending migrations in ascending SemVer order.
 * If a step throws during a non-dry-run execution, invokes `rollback` on the
 * failing step and any previously applied steps in this batch (reverse order),
 * then rethrows the original error.
 */
export async function runMigrationPipeline<TState, TExtra extends object>(
  opts: RunMigrationPipelineOptions<TState, TExtra>,
): Promise<MigrationPipelineResult> {
  const dryRun = Boolean(opts.dryRun);
  for (const m of opts.migrations) defineMigration(m);

  const pending = selectPendingMigrations(opts.currentVersion, opts.targetVersion, opts.appliedIds, opts.migrations);
  const steps: AppliedMigrationStep[] = [];
  const rollbackStack: Array<{
    step: MigrationStep<MigrationContextBase<TState> & TExtra>;
    ctx: MigrationContextBase<TState> & TExtra;
  }> = [];
  let currentVersion = opts.currentVersion;

  for (const step of pending) {
    opts.onStepStart?.(step, dryRun);
    const ctx = opts.contextFactory.build({
      state: opts.state,
      dryRun,
      fromVersion: currentVersion,
      toVersion: step.toVersion,
      options: opts.options,
    });

    try {
      await step.apply(ctx);
      rollbackStack.push({ step, ctx });
      const nextVersion = maxSemver(currentVersion, step.toVersion);
      const record: AppliedMigrationStep = {
        id: step.id,
        fromVersion: step.fromVersion,
        toVersion: step.toVersion,
        appliedAt: new Date().toISOString(),
      };
      if (!dryRun) {
        await opts.onStepApplied?.(record, nextVersion);
      }
      currentVersion = nextVersion;
      steps.push(record);
    } catch (err) {
      if (!dryRun) {
        await rollbackBatch([{ step, ctx }, ...rollbackStack.reverse()], err);
      }
      throw err;
    }
  }

  return {
    fromVersion: opts.currentVersion,
    finalVersion: currentVersion,
    steps,
  };
}

// helpers ---------------------------------------------------------------------

async function rollbackBatch<TCtx>(
  entries: ReadonlyArray<{ step: MigrationStep<TCtx>; ctx: TCtx }>,
  error: unknown,
): Promise<void> {
  const seen = new Set<string>();
  for (const { step, ctx } of entries) {
    if (seen.has(step.id) || !step.rollback) continue;
    seen.add(step.id);
    try {
      await step.rollback(ctx, error);
    } catch {
      /* preserve original migration failure */
    }
  }
}
