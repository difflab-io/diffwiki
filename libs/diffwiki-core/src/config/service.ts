/**
 * `ConfigService`: DI-friendly service for `~/.diffwiki/config.json` and
 * repository `diffwiki.yaml` configuration and protected policy reads.
 *
 * @module
 */

import os from 'node:os';
import path from 'node:path';
import { defineService, type BaseServiceDeps, type ServiceInstance } from '@diffwiki/tsutils/service';
import { defaultCommandRunner, type CommandRunner } from '@diffwiki/tsutils/server/processx';
import { clearConfigValue, getConfigValue, readConfig, setConfigValue, showSystemEnabled, writeConfig } from './io';
import {
  PROJECT_CONFIG_FILE,
  readContext,
  readContextWikis,
  readProjectConfig,
  readProtectedProjectConfig,
  readSiteConfig,
  setContextWikis,
  setProjectTitle,
  type ReadProtectedConfigOptions,
} from './repo-config';
import type { Config } from '../types';

// types -----------------------------------------------------------------------

export interface ConfigServiceDeps extends BaseServiceDeps {
  readonly resolveHome: () => string;
  readonly runner: CommandRunner;
}

export type ConfigServiceApi = ServiceInstance<typeof ConfigService>;

// api -------------------------------------------------------------------------

export const ConfigService = defineService({
  name: 'config',
  defaults: (): ConfigServiceDeps => ({
    resolveHome: defaultHome,
    runner: defaultCommandRunner,
  }),
  create: ({ deps, logger }) => ({
    projectConfigFile: PROJECT_CONFIG_FILE,

    async readHomeConfig(home?: string) {
      const targetHome = home ?? deps.resolveHome();
      const cfg = await readConfig(targetHome);
      logger.debug('config.read', { home: targetHome, version: cfg.version, defaultWiki: cfg.defaultWiki });
      return cfg;
    },

    async writeHomeConfig(config: Config, home?: string) {
      const targetHome = home ?? deps.resolveHome();
      await writeConfig(config, targetHome);
      logger.debug('config.written', { home: targetHome, version: config.version });
    },

    getValue: (key: string) => getConfigValue(key, deps.resolveHome()),

    async setValue(key: string, value: string) {
      await setConfigValue(key, value, deps.resolveHome());
      logger.debug('config.key.set', { key });
    },

    async clearValue(key: string) {
      await clearConfigValue(key, deps.resolveHome());
      logger.debug('config.key.cleared', { key });
    },

    isShowSystemEnabled: () => showSystemEnabled(deps.resolveHome()),
    readProjectConfig: (dir: string) => readProjectConfig(dir),

    async readProtectedProjectConfig(repoRoot: string, opts?: Omit<ReadProtectedConfigOptions, 'runner'>) {
      const cfg = await readProtectedProjectConfig(repoRoot, { ...opts, runner: deps.runner });
      logger.debug('config.project.protected_read', {
        repoRoot,
        hasPolicy: Boolean(cfg?.contributions),
        mode: cfg?.contributions?.mode,
      });
      return cfg;
    },

    readContext: (dir: string) => readContext(dir),
    readContextWikis: (dir: string) => readContextWikis(dir),
    setContextWikis: (dir: string, wikis: string[], paths?: string[]) => setContextWikis(dir, wikis, paths),
    setProjectTitle: (dir: string, title: string | undefined) => setProjectTitle(dir, title),
    readSiteConfig: (dir: string) => readSiteConfig(dir),
  }),
});

// helpers ---------------------------------------------------------------------

function defaultHome(): string {
  const override = process.env.DIFFWIKI_HOME;
  return override && override.length > 0 ? override : path.join(os.homedir(), '.diffwiki');
}
