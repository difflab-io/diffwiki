import { afterEach, describe, expect, it, vi } from 'vitest';
import { configureSync, resetSync, type LogRecord } from '@logtape/logtape';
import { createLibLogger } from './logx';
import { defineService } from './service';

describe('given defineService', () => {
  afterEach(() => {
    resetSync();
    vi.restoreAllMocks();
  });

  describe('when creating a service with default configuration', () => {
    it('then exposes serviceName and binds a scoped LogTape logger under the default root', () => {
      // Arrange
      const records: LogRecord[] = [];
      configureSync({
        sinks: { capture: (record) => records.push(record) },
        loggers: [
          { category: ['diffwiki'], lowestLevel: 'debug', sinks: ['capture'] },
          { category: [], lowestLevel: 'fatal', sinks: [] },
        ],
      });
      const createGreetingService = defineService({
        name: 'greeting',
        create: ({ name, logger }) => ({
          greet(target: string) {
            logger.debug('greeted', { service: name, target });
            return `hello ${target}`;
          },
        }),
      });

      // Act
      const service = createGreetingService();
      const output = service.greet('world');

      // Assert
      expect(createGreetingService.serviceName).toBe('greeting');
      expect(output).toBe('hello world');
      expect(records).toHaveLength(1);
      expect(records[0].category).toEqual(['diffwiki', 'greeting']);
      expect(records[0].properties).toEqual({ service: 'greeting', target: 'world' });
    });

    it('then supports custom root and nested scope segments for the default logger', () => {
      // Arrange
      const records: LogRecord[] = [];
      configureSync({
        sinks: { capture: (record) => records.push(record) },
        loggers: [
          { category: ['custom'], lowestLevel: 'debug', sinks: ['capture'] },
          { category: [], lowestLevel: 'fatal', sinks: [] },
        ],
      });
      const createScopedService = defineService({
        name: 'search',
        root: 'custom',
        scope: ['api', 'search'],
        create: ({ logger }) => ({
          ping() {
            logger.info('pinged');
          },
        }),
      });

      // Act
      createScopedService().ping();

      // Assert
      expect(records).toHaveLength(1);
      expect(records[0].category).toEqual(['custom', 'api', 'search']);
    });
  });

  describe('when injecting a custom logger', () => {
    it('then routes service log calls to the injected logger instead of the default logger', () => {
      // Arrange
      const records: LogRecord[] = [];
      configureSync({
        sinks: { capture: (record) => records.push(record) },
        loggers: [
          { category: ['diffwiki'], lowestLevel: 'debug', sinks: ['capture'] },
          { category: ['test'], lowestLevel: 'debug', sinks: ['capture'] },
          { category: [], lowestLevel: 'fatal', sinks: [] },
        ],
      });
      const injectedLogger = createLibLogger('test', 'injected');
      const createAuditService = defineService({
        name: 'audit',
        create: ({ logger }) => ({
          record(action: string) {
            logger.warn('audit event', { action });
          },
        }),
      });

      // Act
      createAuditService({ logger: injectedLogger }).record('refresh');

      // Assert
      expect(records).toHaveLength(1);
      expect(records[0].category).toEqual(['test', 'injected']);
      expect(records[0].properties).toEqual({ action: 'refresh' });
    });
  });

  describe('when providing default dependencies and partial overrides', () => {
    it('then merges overrides onto defaults while keeping untouched defaults intact', () => {
      // Arrange
      interface ClockDeps {
        now: () => number;
        prefix: string;
      }
      const createClockService = defineService({
        name: 'clock',
        defaults: (): ClockDeps => ({
          now: () => 100,
          prefix: 'ts',
        }),
        create: ({ deps }) => ({
          stamp() {
            return `${deps.prefix}:${deps.now()}`;
          },
        }),
      });

      // Act
      const defaultStamp = createClockService().stamp();
      const overriddenStamp = createClockService({ deps: { now: () => 42 } }).stamp();

      // Assert
      expect(defaultStamp).toBe('ts:100');
      expect(overriddenStamp).toBe('ts:42');
    });
  });
});
