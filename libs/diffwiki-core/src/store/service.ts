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

import { defineService, type BaseServiceDeps, type ServiceInstance } from '@diffwiki/tsutils/service';
import type { WikiEntry, WikiRegistry } from '../types';
import { detectLegacyLayout, ensureHome, type EnsureHomeOptions } from './home';
import {
  assertHomeCurrent,
  detectHomeVersionStatus,
  runMigrations,
  type DetectHomeVersionOptions,
  type RunMigrationsOptions,
} from './migrate';
import { resolveHome } from './paths';
import { readRegistry, registerWiki, unregisterWiki, writeRegistry } from './registry';
import { resolveHomePaths } from './schema';

// types -----------------------------------------------------------------------

export interface StoreServiceDeps extends BaseServiceDeps {
  readonly resolveHome: () => string;
}

export type StoreServiceApi = ServiceInstance<typeof StoreService>;

// api -------------------------------------------------------------------------

export const StoreService = defineService({
  name: 'store',
  defaults: (): StoreServiceDeps => ({
    resolveHome,
  }),
  create: ({ deps, logger }) => ({
    paths: (home?: string) => resolveHomePaths(home ?? deps.resolveHome()),
    detectLegacyLayout: (home?: string) => detectLegacyLayout(home ?? deps.resolveHome()),

    async ensureHome(opts?: EnsureHomeOptions) {
      await ensureHome(opts);
      logger.debug('store.home.ensured', { home: deps.resolveHome() });
    },

    detectHomeVersionStatus: (opts?: DetectHomeVersionOptions) =>
      detectHomeVersionStatus({ home: deps.resolveHome(), ...opts }),
    assertHomeCurrent: (opts?: DetectHomeVersionOptions) => assertHomeCurrent({ home: deps.resolveHome(), ...opts }),

    async runMigrations(opts?: RunMigrationsOptions) {
      const res = await runMigrations({ home: deps.resolveHome(), ...opts });
      logger.debug('store.migrations.run', {
        dryRun: Boolean(opts?.dryRun),
        fromVersion: res.fromVersion,
        toVersion: res.toVersion,
        stepsCount: res.steps.length,
      });
      return res;
    },

    async readRegistry(home?: string) {
      const reg = await readRegistry(home ?? deps.resolveHome());
      logger.debug('store.registry.read', { count: reg.wikis.length });
      return reg;
    },

    async writeRegistry(registry: WikiRegistry, home?: string) {
      await writeRegistry(registry, home ?? deps.resolveHome());
      logger.debug('store.registry.written', { count: registry.wikis.length });
    },

    async registerWiki(entry: WikiEntry, home?: string) {
      await registerWiki(entry, home ?? deps.resolveHome());
      logger.debug('store.wiki.registered', { slug: entry.slug, writable: entry.writable, managed: entry.managed });
    },

    async unregisterWiki(slug: string, home?: string) {
      await unregisterWiki(slug, home ?? deps.resolveHome());
      logger.debug('store.wiki.unregistered', { slug });
    },
  }),
});
