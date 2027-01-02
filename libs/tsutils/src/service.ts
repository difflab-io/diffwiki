/**
 * Lightweight dependency-injection and structured-logging service primitive.
 *
 * Services defined with `defineService()` accept partial dependency overrides
 * (including a scoped LogTape `logger`) so domain logic stays testable,
 * composable across CLI and web hosts, and observable via JSONL debug logs.
 *
 * @module
 */

import { createLibLogger, type Logger } from './logx';

// types -----------------------------------------------------------------------

export interface BaseServiceDeps {
  readonly logger?: Logger;
}

export interface ServiceContext<TDeps extends BaseServiceDeps> {
  readonly deps: TDeps;
  readonly logger: Logger;
}

export interface ServiceDefinition<TDeps extends BaseServiceDeps, TApi extends object> {
  readonly name: string;
  readonly logRoot?: string;
  readonly defaults: () => TDeps;
  readonly create: (ctx: ServiceContext<TDeps>) => TApi;
}

export interface ServiceFactory<TDeps extends BaseServiceDeps, TApi extends object> {
  readonly name: string;
  create(overrides?: Partial<TDeps>): TApi;
  readonly default: TApi;
}

/** Extract the service instance type produced by a `defineService()` factory. */
export type ServiceInstance<TFactory extends { readonly default: object }> = TFactory['default'];

// api -------------------------------------------------------------------------

/**
 * Define a typed, DI-friendly service factory with an automatically scoped
 * LogTape logger and a lazy `.default` singleton.
 */
export function defineService<TDeps extends BaseServiceDeps, TApi extends object>(
  spec: ServiceDefinition<TDeps, TApi>,
): ServiceFactory<TDeps, TApi> {
  let cachedDefault: TApi | undefined;

  const build = (overrides?: Partial<TDeps>): TApi => {
    const base = spec.defaults();
    const deps: TDeps = overrides ? { ...base, ...overrides } : base;
    const logger = deps.logger ?? createLibLogger(spec.logRoot ?? 'diffwiki', spec.name);
    return spec.create({ deps, logger });
  };

  return {
    name: spec.name,
    create: build,
    get default(): TApi {
      if (!cachedDefault) {
        cachedDefault = build();
      }
      return cachedDefault;
    },
  };
}
