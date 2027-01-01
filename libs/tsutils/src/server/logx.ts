/**
 * Node-only LogTape logging setup: stderr-only sink paired with a rotating file sink.
 *
 * @module
 */

import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { getRotatingFileSink } from '@logtape/file';
import { configureSync, getConfig, type LogLevel, type LogRecord } from '@logtape/logtape';
import { formatJsonlRecord, formatLogLine } from '../logx';

// types -----------------------------------------------------------------------

export interface StderrFileLoggingOptions {
  root: string;
  level: LogLevel;
  logFilePath: string;
  format?: 'text' | 'jsonl';
}

// api -------------------------------------------------------------------------

/**
 * Configure LogTape with a custom `process.stderr` sink and a rotating file
 * sink. Never writes to `process.stdout`. Idempotent via `getConfig()`.
 */
export function configureStderrAndFileLogging(opts: StderrFileLoggingOptions): boolean {
  if (getConfig() != null) return false;

  mkdirSync(path.dirname(opts.logFilePath), { recursive: true });
  const formatter = opts.format === 'jsonl' ? formatJsonlRecord : formatLogLine;
  const stderrSink = (record: LogRecord): void => {
    process.stderr.write(`${formatter(record)}\n`);
  };

  configureSync({
    sinks: {
      stderr: stderrSink,
      file: getRotatingFileSink(opts.logFilePath),
    },
    loggers: [
      { category: [opts.root], lowestLevel: opts.level, sinks: ['stderr', 'file'] },
      { category: [], lowestLevel: 'fatal', sinks: [] },
    ],
  });
  return true;
}
