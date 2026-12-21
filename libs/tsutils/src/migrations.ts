/**
 * Generic SemVer-keyed migration pipeline primitives using a context-token pattern.
 *
 * `defineMigrationContext` creates a typed context token from a builder callback.
 * Passing that token to `defineMigration(ctx, step)` and `runMigrations(ctx, opts)`
 * infers `ctx` automatically with zero explicit generics at call sites.
 *
 * @module
 */

import { compareSemver, maxSemver, parseSemver } from './semver';

// types -----------------------------------------------------------------------

export interface MigrationBase {
  dryRun: boolean;
  fromVersion: string;
  toVersion: string;
  options?: Record<string, unknown>;
}

export interface MigrationContextToken<TInput, TCtx> {
  readonly build: (input: TInput, base: MigrationBase) => TCtx;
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

export interface RunMigrationsPipelineOptions<TInput, TCtx> {
  input: TInput;
  currentVersion: string;
  targetVersion: string;
  appliedIds: ReadonlySet<string>;
  migrations: readonly MigrationStep<TCtx>[];
  dryRun?: boolean;
  options?: Record<string, unknown>;
  onStepStart?: (step: MigrationStep<TCtx>, dryRun: boolean) => void;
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
 * Create a typed migration context token from a builder callback.
 * Pass the returned token to `defineMigration(ctx, step)` and `runMigrations(ctx, opts)`.
 */
export function defineMigrationContext<TInput, TCtx>(
  build: (input: TInput, base: MigrationBase) => TCtx,
): MigrationContextToken<TInput, TCtx> {
  return { build };
}

/** Define and validate a SemVer-keyed migration step bound to a context token. */
export function defineMigration<TInput, TCtx>(
  _context: MigrationContextToken<TInput, TCtx>,
  step: MigrationStep<TCtx>,
): MigrationStep<TCtx> {
  return validateMigrationStep(step);
}

/**
 * Select unapplied migrations reachable by chaining forward from `currentVersion`
 * to `targetVersion` (`fromVersion <= effectiveVersion < toVersion <= targetVersion`),
 * ordered by ascending `toVersion` (preserving declaration order on ties).
 */
export function selectPendingMigrations<TCtx>(
  currentVersion: string,
  targetVersion: string,
  appliedIds: ReadonlySet<string>,
  migrations: readonly MigrationStep<TCtx>[],
): MigrationStep<TCtx>[] {
  const remaining = migrations
    .map((m, index) => ({ m, index }))
    .filter(({ m }) => !appliedIds.has(m.id) && compareSemver(m.toVersion, targetVersion) <= 0)
    .sort((a, b) => compareSemver(a.m.toVersion, b.m.toVersion) || a.index - b.index);

  const selected: MigrationStep<TCtx>[] = [];
  const picked = new Set<number>();
  let effectiveVersion = currentVersion;

  while (true) {
    const eligible = remaining.filter(
      ({ m, index }) =>
        !picked.has(index) &&
        compareSemver(effectiveVersion, m.fromVersion) >= 0 &&
        compareSemver(effectiveVersion, m.toVersion) < 0,
    );
    if (eligible.length === 0) break;
    const minToVersion = eligible[0].m.toVersion;
    for (const item of eligible) {
      if (compareSemver(item.m.toVersion, minToVersion) !== 0) break;
      picked.add(item.index);
      selected.push(item.m);
    }
    effectiveVersion = maxSemver(effectiveVersion, minToVersion);
  }

  return selected;
}

/**
 * Execute all pending migrations in ascending SemVer order.
 * On non-dry-run failure, invokes optional `rollback(ctx, err)` hooks in reverse
 * order before rethrowing the original error.
 */
export async function runMigrations<TInput, TCtx>(
  context: MigrationContextToken<TInput, TCtx>,
  opts: RunMigrationsPipelineOptions<TInput, TCtx>,
): Promise<MigrationPipelineResult> {
  const dryRun = Boolean(opts.dryRun);
  for (const m of opts.migrations) validateMigrationStep(m);

  const pending = selectPendingMigrations(opts.currentVersion, opts.targetVersion, opts.appliedIds, opts.migrations);
  const steps: AppliedMigrationStep[] = [];
  const rollbackStack: Array<{ step: MigrationStep<TCtx>; ctx: TCtx }> = [];
  let currentVersion = opts.currentVersion;

  for (const step of pending) {
    opts.onStepStart?.(step, dryRun);
    const ctx = context.build(opts.input, {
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

function validateMigrationStep<TCtx>(migration: MigrationStep<TCtx>): MigrationStep<TCtx> {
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
