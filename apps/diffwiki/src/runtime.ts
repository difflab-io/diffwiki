import {
  ChecksumVerificationError,
  DiffwikiError,
  MigrationDefinitionError,
  TargetConflictError,
  ensureHome,
  SyncConflictError,
} from 'diffwiki-core';
import { detectUiDriftLocal } from './ui-server';
import { version as cliVersion } from './version';

// types -----------------------------------------------------------------------

export interface WithErrorsOptions {
  /** Whether to run `ensureHome()` + startup UI drift check before the command (default: true). */
  guardHome?: boolean;
}

// api -------------------------------------------------------------------------

/**
 * Wrap an async Commander action: runs the startup home guard and lightweight
 * local UI drift notice for normal commands, formats expected DiffwikiErrors to
 * stderr + non-zero exit, and rethrows unexpected errors loudly.
 */
export function withErrors<A extends unknown[]>(
  fn: (...args: A) => Promise<void>,
  opts: WithErrorsOptions = {},
): (...args: A) => Promise<void> {
  const guardHome = opts.guardHome ?? true;
  return async (...args: A): Promise<void> => {
    try {
      if (guardHome) {
        await ensureHome({ cliVersion });
        const jsonRequested = hasJsonFlag(args);
        if (!jsonRequested) {
          const drift = await detectUiDriftLocal(cliVersion);
          if (drift) {
            console.error(`! ${drift}`);
          }
        }
      }
      await fn(...args);
    } catch (error) {
      if (error instanceof SyncConflictError) {
        console.error(formatSyncConflictError(error));
        process.exitCode = 1;
        return;
      }
      if (
        error instanceof DiffwikiError ||
        error instanceof ChecksumVerificationError ||
        error instanceof TargetConflictError ||
        error instanceof MigrationDefinitionError
      ) {
        const prefix = error.name === 'DiffwikiError' ? '' : `${error.name}: `;
        console.error(`✖ ${prefix}${error.message}`);
        process.exitCode = 1;
        return;
      }
      throw error;
    }
  };
}

/** Commander variadic collector: `-t a -t b` → ["a", "b"]. */
export const collect = (value: string, previous: string[]): string[] => previous.concat([value]);

/** Comma-split collected tag values: ["a,b", "c d"] → ["a", "b", "c d"]. */
export const splitTags = (raw: string[]): string[] =>
  raw
    .flatMap((t) => t.split(','))
    .map((t) => t.trim())
    .filter((t) => t.length > 0);

// helpers ---------------------------------------------------------------------

function hasJsonFlag(args: unknown[]): boolean {
  for (const arg of args) {
    if (arg && typeof arg === 'object' && 'json' in arg && (arg as { json?: unknown }).json === true) {
      return true;
    }
  }
  return process.argv.includes('--json');
}

function formatSyncConflictError(error: SyncConflictError): string {
  const lines = ['✖ SyncConflictError: rebase stopped with unresolved conflict(s):'];
  if (error.conflicts.length > 0) {
    for (const file of error.conflicts) {
      lines.push(`  - ${file}`);
    }
  } else {
    lines.push(`  ${error.message}`);
  }
  lines.push(
    'Resolve conflicted files, run `git add`, then run `diffwiki pull --continue` or `diffwiki pull --abort`.',
  );
  return lines.join('\n');
}
