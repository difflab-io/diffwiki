/**
 * CLI-side LogTape configuration built on `@diffwiki/tsutils/server/logx`.
 *
 * Installs a `process.stderr`-only sink and a rotating file sink under
 * `~/.diffwiki/logs/diffwiki.log`. Never writes logs to `process.stdout`.
 *
 * @module
 */

import os from 'node:os';
import path from 'node:path';
import { resolveLogLevel, type LogLevel } from '@diffwiki/tsutils/logx';
import { configureStderrAndFileLogging } from '@diffwiki/tsutils/server/logx';

// api -------------------------------------------------------------------------

/**
 * Configure LogTape for the CLI idempotently. Scans `argv` for `-v`, `--verbose`,
 * and `--log <level>` before falling back to `DIFFWIKI_LOG` and default `warning`.
 */
export function configureCliLogging(argv: readonly string[] = process.argv): void {
  if (configured) return;
  const level = resolveCliLevel(argv);
  const logFilePath = path.join(diffwikiHome(), 'logs', 'diffwiki.log');
  const format = process.env.DIFFWIKI_LOG_FORMAT === 'jsonl' ? 'jsonl' : 'text';
  configureStderrAndFileLogging({ root: 'diffwiki', level, logFilePath, format });
  configured = true;
}

// helpers ---------------------------------------------------------------------

let configured = false;

function diffwikiHome(): string {
  const override = process.env.DIFFWIKI_HOME;
  return override && override.length > 0 ? override : path.join(os.homedir(), '.diffwiki');
}

function resolveCliLevel(argv: readonly string[]): LogLevel {
  if (argv.includes('-v') || argv.includes('--verbose')) return 'debug';
  const flagIdx = argv.indexOf('--log');
  const flagValue = flagIdx !== -1 ? argv[flagIdx + 1] : undefined;
  return resolveLogLevel(flagValue ? { DIFFWIKI_LOG: flagValue } : process.env, 'DIFFWIKI_LOG', 'warning');
}
