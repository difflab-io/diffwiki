import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetSync, type LogRecord } from '@logtape/logtape';
import { configureConsoleLogging, createLibLogger, formatLogLine, resolveLogLevel } from './logx';
import { configureStderrAndFileLogging } from './logx-node';

describe('given logx helpers', () => {
  afterEach(() => {
    resetSync();
    vi.restoreAllMocks();
  });

  describe('when resolving a log level from environment variables', () => {
    it('then normalizes warn to warning and falls back to the provided default', () => {
      // Arrange
      const envWarn = { DIFFWIKI_LOG: 'WARN' };
      const envInvalid = { DIFFWIKI_LOG: 'verbose' };

      // Act
      const parsedWarn = resolveLogLevel(envWarn, 'DIFFWIKI_LOG', 'warning');
      const parsedFallback = resolveLogLevel(envInvalid, 'DIFFWIKI_LOG', 'error');

      // Assert
      expect(parsedWarn).toBe('warning');
      expect(parsedFallback).toBe('error');
    });
  });

  describe('when formatting a structured log record', () => {
    it('then emits level, dotted category, message, and JSON properties', () => {
      // Arrange
      const record: LogRecord = {
        category: ['diffwiki', 'search'],
        level: 'debug',
        message: ['query complete'],
        rawMessage: 'query complete',
        timestamp: Date.now(),
        properties: { engine: 'native', hits: 3 },
      };

      // Act
      const line = formatLogLine(record);

      // Assert
      expect(line).toBe('DEBUG [diffwiki.search] query complete {"engine":"native","hits":3}');
    });
  });

  describe('when configuring console logging repeatedly', () => {
    it('then configures once and stays idempotent on repeat calls', () => {
      // Arrange & Act
      const first = configureConsoleLogging({ root: 'diffwiki', level: 'info' });
      const second = configureConsoleLogging({ root: 'diffwiki', level: 'debug' });

      // Assert
      expect(first).toBe(true);
      expect(second).toBe(false);
    });
  });

  describe('when configuring stderr and rotating file logging', () => {
    it('then writes records only to stderr and the log file without touching stdout', async () => {
      // Arrange
      const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tsutils-logx-'));
      const logFile = path.join(tmp, 'logs', 'app.log');
      const stderrChunks: string[] = [];
      const stdoutChunks: string[] = [];
      vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
        stderrChunks.push(String(chunk));
        return true;
      });
      vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
        stdoutChunks.push(String(chunk));
        return true;
      });

      // Act
      const configured = configureStderrAndFileLogging({ root: 'diffwiki', level: 'debug', logFilePath: logFile });
      createLibLogger('diffwiki', 'cli').debug('booted', { mode: 'test' });
      resetSync();
      const fileStat = await fs.stat(logFile);

      // Assert
      expect(configured).toBe(true);
      expect(stdoutChunks).toEqual([]);
      expect(stderrChunks.join('')).toContain('DEBUG [diffwiki.cli] booted {"mode":"test"}');
      expect(fileStat.size).toBeGreaterThan(0);

      await fs.rm(tmp, { recursive: true, force: true });
    });
  });
});
