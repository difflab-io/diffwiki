/**
 * Generic SemVer-keyed migration pipeline primitives.
 *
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

export interface MigrationStep<TCtx, TOutcome = void> {
  id: string;
  fromVersion: string;
  toVersion: string;
  description?: string;
  apply(ctx: TCtx): Promise<TOutcome | void>;
  rollback?(ctx: TCtx, error: unknown): Promise<void>;
}

export interface RunMigrationPipelineOptions<TState, TExtra extends object, TOutcome> {
  currentVersion: string;
  targetVersion: string;
  appliedIds: ReadonlySet<string>;
  migrations: readonly MigrationStep<MigrationContextBase<TState> & TExtra, TOutcome>[];
  state: TState;
  dryRun?: boolean;
  options?: Record<string, unknown>;
  contextFactory: MigrationContextFactory<TState, TExtra>;
  onStepStart?: (step: MigrationStep<MigrationContextBase<TState> & TExtra, TOutcome>, dryRun: boolean) => void;
  onStepApplied?: (
    step: MigrationStep<MigrationContextBase<TState> & TExtra, TOutcome>,
    outcome: TOutcome | undefined,
    nextVersion: string,
  ) => Promise<void> | void;
}

export interface PipelineStepExecution<TOutcome> {
  id: string;
  fromVersion: string;
  toVersion: string;
  appliedAt: string;
  outcome?: TOutcome;
}

export interface MigrationPipelineResult<TOutcome> {
  fromVersion: string;
  finalVersion: string;
  steps: PipelineStepExecution<TOutcome>[];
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
export function defineMigration<TCtx, TOutcome = void>(
  migration: MigrationStep<TCtx, TOutcome>,
): MigrationStep<TCtx, TOutcome> {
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
export function selectPendingMigrations<TCtx, TOutcome>(
  currentVersion: string,
  targetVersion: string,
  appliedIds: ReadonlySet<string>,
  migrations: readonly MigrationStep<TCtx, TOutcome>[],
): MigrationStep<TCtx, TOutcome>[] {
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
 * failing step and any previously applied steps in this batch (reverse order).
 */
export async function runMigrationPipeline<TState, TExtra extends object, TOutcome>(
  opts: RunMigrationPipelineOptions<TState, TExtra, TOutcome>,
): Promise<MigrationPipelineResult<TOutcome>> {
  const dryRun = Boolean(opts.dryRun);
  for (const m of opts.migrations) defineMigration(m);

  const pending = selectPendingMigrations(opts.currentVersion, opts.targetVersion, opts.appliedIds, opts.migrations);
  const steps: PipelineStepExecution<TOutcome>[] = [];
  const rollbackStack: Array<{
    step: MigrationStep<MigrationContextBase<TState> & TExtra, TOutcome>;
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
      const outcome = (await step.apply(ctx)) ?? undefined;
      rollbackStack.push({ step, ctx });
      const nextVersion = maxSemver(currentVersion, step.toVersion);
      if (!dryRun) {
        await opts.onStepApplied?.(step, outcome, nextVersion);
      }
      currentVersion = nextVersion;
      steps.push({
        id: step.id,
        fromVersion: step.fromVersion,
        toVersion: step.toVersion,
        appliedAt: new Date().toISOString(),
        outcome,
      });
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

async function rollbackBatch<TCtx, TOutcome>(
  entries: ReadonlyArray<{ step: MigrationStep<TCtx, TOutcome>; ctx: TCtx }>,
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
