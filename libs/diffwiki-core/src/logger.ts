/**
 * Centralized logging for diffwiki host code, built on `@diffwiki/tsutils/logx`.
 *
 * diffwiki-core is a library: it obtains loggers via {@link getLogger} and emits
 * records without calling `configure()`. All loggers live under `['diffwiki', ...]`.
 *
 * @module
 */

import {
  createLibLogger,
  resolveLogLevel as resolveEnvLogLevel,
  type LogLevel,
  type Logger,
} from '@diffwiki/tsutils/logx';

// types -----------------------------------------------------------------------

export type DiffwikiLogLevel = LogLevel;

// api -------------------------------------------------------------------------

/** Get a diffwiki logger under the shared `['diffwiki', ...]` category root. */
export function getLogger(scope: string | string[]): Logger {
  return createLibLogger('diffwiki', scope);
}

/** Resolve the diffwiki log level from `DIFFWIKI_LOG` (default `warning`). */
export function resolveLogLevel(env: NodeJS.ProcessEnv = process.env): DiffwikiLogLevel {
  return resolveEnvLogLevel(env, 'DIFFWIKI_LOG', 'warning');
}
