import { configureSync, resetSync } from '@logtape/logtape';
import { afterEach, describe, expect, it } from 'vitest';
import { createJsonlSink, createLibLogger } from './logx';
import { defineService, type BaseServiceDeps } from './service';

// fixtures --------------------------------------------------------------------

interface GreeterDeps extends BaseServiceDeps {
  readonly prefix: string;
}

const GreeterService = defineService({
  name: 'greeter',
  logRoot: 'test',
  defaults: (): GreeterDeps => ({ prefix: 'Hello' }),
  create: ({ deps, logger }) => ({
    greet(name: string): string {
      logger.debug('greeting {name}', { name, prefix: deps.prefix });
      return `${deps.prefix}, ${name}!`;
    },
  }),
});

afterEach(() => {
  resetSync();
});

// unit ------------------------------------------------------------------------

describe('given a service defined with default dependencies and structured logging', () => {
  it('when called through its default instance, then it uses default dependencies and caches the singleton', () => {
    // Arrange & Act
    const first = GreeterService.default;
    const second = GreeterService.default;
    const message = first.greet('world');

    // Assert
    expect(first).toBe(second);
    expect(message).toBe('Hello, world!');
  });

  it('when a caller injects dependency overrides and a JSONL log sink, then the service runs with those overrides and emits structured JSONL records', () => {
    // Arrange
    const lines: string[] = [];
    configureSync({
      sinks: { jsonl: createJsonlSink((line) => lines.push(line)) },
      loggers: [
        { category: ['test'], lowestLevel: 'debug', sinks: ['jsonl'] },
        { category: [], lowestLevel: 'fatal', sinks: [] },
      ],
    });
    const customLogger = createLibLogger('test', ['custom', 'greeter']);
    const greeter = GreeterService.create({ prefix: 'Hi', logger: customLogger });

    // Act
    const message = greeter.greet('Alice');

    // Assert
    expect(message).toBe('Hi, Alice!');
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]) as Record<string, unknown>;
    expect(parsed.level).toBe('debug');
    expect(parsed.category).toBe('test.custom.greeter');
    expect(parsed.name).toBe('Alice');
    expect(parsed.prefix).toBe('Hi');
    expect(typeof parsed.timestamp).toBe('string');
  });
});
