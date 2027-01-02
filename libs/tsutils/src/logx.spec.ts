import { afterEach, describe, expect, it, vi } from 'vitest';
import { configureSync, resetSync, type LogRecord } from '@logtape/logtape';
import { configureConsoleLogging, createLibLogger, formatLogLine, resolveLogLevel } from './logx';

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

  describe('when creating scoped library loggers', () => {
    it('then nests string and array scopes under the root category and stays silent when unconfigured', () => {
      // Arrange
      expect(() => createLibLogger('diffwiki', 'query').error('no sink yet')).not.toThrow();
      const records: LogRecord[] = [];
      configureSync({
        sinks: { mem: (record: LogRecord) => records.push(record) },
        loggers: [
          { category: ['diffwiki'], lowestLevel: 'trace', sinks: ['mem'] },
          { category: [], lowestLevel: 'fatal', sinks: [] },
        ],
      });

      // Act
      createLibLogger('diffwiki', 'query').info('hello');
      createLibLogger('diffwiki', ['search', 'qmd']).warn('stale');

      // Assert
      expect(records).toHaveLength(2);
      expect(records[0].category).toEqual(['diffwiki', 'query']);
      expect(records[1].category).toEqual(['diffwiki', 'search', 'qmd']);
      expect(records[1].level).toBe('warning');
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
});
