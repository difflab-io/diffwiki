/**
 * Browser-safe LogTape logging helpers (library loggers, level resolution,
 * formatting, and idempotent console configuration).
 *
 * @module
 */

import {
  configureSync,
  getConfig,
  getConsoleSink,
  getLogger as logtapeGetLogger,
  type LogLevel,
  type Logger,
  type LogRecord,
  type Sink,
} from '@logtape/logtape';

// types -----------------------------------------------------------------------

export type { LogLevel, Logger, LogRecord, Sink };

export interface ConsoleLoggingOptions {
  root: string;
  level: LogLevel;
}

// api -------------------------------------------------------------------------

export const LOG_LEVELS: readonly LogLevel[] = ['trace', 'debug', 'info', 'warning', 'error', 'fatal'];

/** Acquire a LogTape library logger under `[root, ...scope]` without configuring sinks. */
export function createLibLogger(root: string, scope: string | readonly string[]): Logger {
  const parts = typeof scope === 'string' ? [scope] : scope;
  return logtapeGetLogger([root, ...parts]);
}

/**
 * Resolve a LogTape level from an environment record, accepting `warn` as an
 * alias for `warning`, and falling back to `fallback` when unset or invalid.
 */
export function resolveLogLevel(
  env: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {},
  envKey = 'LOG_LEVEL',
  fallback: LogLevel = 'warning',
): LogLevel {
  const raw = (env[envKey] ?? '').trim().toLowerCase();
  const normalized = raw === 'warn' ? 'warning' : raw;
  return (LOG_LEVELS as readonly string[]).includes(normalized) ? (normalized as LogLevel) : fallback;
}

/** Format a LogTape record as `LEVEL [category] message {props}` on a single line. */
export function formatLogLine(record: LogRecord): string {
  const category = record.category.join('.');
  const message = record.message.map((part) => (typeof part === 'string' ? part : String(part))).join('');
  const propKeys = Object.keys(record.properties);
  const props = propKeys.length > 0 ? ` ${JSON.stringify(record.properties)}` : '';
  return `${record.level.toUpperCase()} [${category}] ${message}${props}`;
}

/** Serialize a LogTape record into one structured JSONL entry for machine and E2E debugging. */
export function formatJsonlRecord(record: LogRecord): string {
  const message = record.message.map((part) => (typeof part === 'string' ? part : String(part))).join('');
  return JSON.stringify({
    timestamp: new Date(record.timestamp).toISOString(),
    level: record.level,
    category: record.category.join('.'),
    message,
    ...record.properties,
  });
}

/** Create a LogTape sink that emits one JSONL line per log record to `writeLine`. */
export function createJsonlSink(writeLine: (line: string) => void): Sink {
  return (record: LogRecord): void => {
    writeLine(formatJsonlRecord(record));
  };
}

/**
 * Configure a LogTape console sink for `[root]` idempotently.
 * Safe across Vite SSR module re-evaluations because it checks `getConfig()`.
 */
export function configureConsoleLogging(opts: ConsoleLoggingOptions): boolean {
  if (getConfig() != null) return false;
  configureSync({
    sinks: { console: getConsoleSink() },
    loggers: [
      { category: [opts.root], lowestLevel: opts.level, sinks: ['console'] },
      { category: [], lowestLevel: 'fatal', sinks: [] },
    ],
  });
  return true;
}
