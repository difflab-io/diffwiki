/**
 * Application service factory helper pairing injectable LogTape loggers with
 * overridable dependency defaults.
 *
 * @module
 */

import { createLibLogger, type Logger } from './logx';

// types -----------------------------------------------------------------------

export interface ServiceContext<TDeps extends object = Record<string, never>> {
  readonly name: string;
  readonly logger: Logger;
  readonly deps: TDeps;
}

export interface ServiceOptions<TDeps extends object = Record<string, never>> {
  logger?: Logger;
  deps?: Partial<TDeps>;
}

export interface ServiceDefinition<TService, TDeps extends object = Record<string, never>> {
  readonly name: string;
  readonly root?: string;
  readonly scope?: string | readonly string[];
  readonly defaults?: () => TDeps;
  readonly create: (ctx: ServiceContext<TDeps>) => TService;
}

export interface ServiceFactory<TService, TDeps extends object = Record<string, never>> {
  (options?: ServiceOptions<TDeps>): TService;
  readonly serviceName: string;
}

// api -------------------------------------------------------------------------

/**
 * Define a typed service factory with a default scoped LogTape logger and
 * overridable dependency defaults.
 */
export function defineService<TService, TDeps extends object = Record<string, never>>(
  spec: ServiceDefinition<TService, TDeps>,
): ServiceFactory<TService, TDeps> {
  const factory = (options: ServiceOptions<TDeps> = {}): TService => {
    const logger = options.logger ?? createLibLogger(spec.root ?? 'diffwiki', spec.scope ?? spec.name);
    const baseDeps = (spec.defaults ? spec.defaults() : {}) as TDeps;
    const deps = options.deps ? ({ ...baseDeps, ...options.deps } as TDeps) : baseDeps;
    return spec.create({ name: spec.name, logger, deps });
  };

  return Object.assign(factory, { serviceName: spec.name });
}
