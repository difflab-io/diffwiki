/**
 * `StoreService`: DI-friendly storage service strictly scoped to Diffwiki
 * home location/layout, bootstrap, SemVer store migrations, and `wikis.json`
 * registry persistence.
 *
 * File parsing and domain content semantics live in `ArticleService` and
 * `MetaService` rather than in the store layer.
 *
 * @module
 */

import { defineService, type BaseServiceDeps } from '@diffwiki/tsutils/service';
import type { WikiEntry, WikiRegistry } from '../types';
import { detectLegacyLayout, ensureHome, type EnsureHomeOptions } from './home';
import {
  assertHomeCurrent,
  detectHomeVersionStatus,
  runMigrations,
  type DetectHomeVersionOptions,
  type HomeVersionStatus,
  type MigrationRunResult,
  type RunMigrationsOptions,
} from './migrate';
import { resolveHome } from './paths';
import { readRegistry, registerWiki, unregisterWiki, writeRegistry } from './registry';
import { resolveHomePaths, type DiffwikiHomePaths } from './schema';

// types -----------------------------------------------------------------------

export interface StoreServiceDeps extends BaseServiceDeps {
  readonly resolveHome: () => string;
}

export interface StoreServiceApi {
  paths(home?: string): DiffwikiHomePaths;
  detectLegacyLayout(home?: string): Promise<boolean>;
  ensureHome(opts?: EnsureHomeOptions): Promise<void>;
  detectHomeVersionStatus(opts?: DetectHomeVersionOptions): Promise<HomeVersionStatus>;
  assertHomeCurrent(opts?: DetectHomeVersionOptions): Promise<HomeVersionStatus>;
  runMigrations(opts?: RunMigrationsOptions): Promise<MigrationRunResult>;
  readRegistry(home?: string): Promise<WikiRegistry>;
  writeRegistry(registry: WikiRegistry, home?: string): Promise<void>;
  registerWiki(entry: WikiEntry, home?: string): Promise<void>;
  unregisterWiki(slug: string, home?: string): Promise<void>;
}

// api -------------------------------------------------------------------------

export const StoreService = defineService<StoreServiceDeps, StoreServiceApi>({
  name: 'store',
  defaults: () => ({
    resolveHome,
  }),
  create: ({ deps, logger }) => ({
    paths: (home) => resolveHomePaths(home ?? deps.resolveHome()),
    detectLegacyLayout: (home) => detectLegacyLayout(home ?? deps.resolveHome()),

    async ensureHome(opts) {
      await ensureHome(opts);
      logger.debug('store.home.ensured', { home: deps.resolveHome() });
    },

    detectHomeVersionStatus: (opts) => detectHomeVersionStatus({ home: deps.resolveHome(), ...opts }),
    assertHomeCurrent: (opts) => assertHomeCurrent({ home: deps.resolveHome(), ...opts }),

    async runMigrations(opts) {
      const res = await runMigrations({ home: deps.resolveHome(), ...opts });
      logger.debug('store.migrations.run', {
        dryRun: Boolean(opts?.dryRun),
        fromVersion: res.fromVersion,
        toVersion: res.toVersion,
        stepsCount: res.steps.length,
      });
      return res;
    },

    async readRegistry(home) {
      const reg = await readRegistry(home ?? deps.resolveHome());
      logger.debug('store.registry.read', { count: reg.wikis.length });
      return reg;
    },

    async writeRegistry(registry, home) {
      await writeRegistry(registry, home ?? deps.resolveHome());
      logger.debug('store.registry.written', { count: registry.wikis.length });
    },

    async registerWiki(entry, home) {
      await registerWiki(entry, home ?? deps.resolveHome());
      logger.debug('store.wiki.registered', { slug: entry.slug, writable: entry.writable, managed: entry.managed });
    },

    async unregisterWiki(slug, home) {
      await unregisterWiki(slug, home ?? deps.resolveHome());
      logger.debug('store.wiki.unregistered', { slug });
    },
  }),
});
