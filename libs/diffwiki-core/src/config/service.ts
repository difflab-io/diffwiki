/**
 * `ConfigService`: DI-friendly service for `~/.diffwiki/config.json` and
 * repository `diffwiki.yaml` configuration and protected policy reads.
 *
 * @module
 */

import os from 'node:os';
import path from 'node:path';
import { defineService, type BaseServiceDeps } from '@diffwiki/tsutils/service';
import { defaultCommandRunner, type CommandRunner } from '@diffwiki/tsutils/server/processx';
import { clearConfigValue, getConfigValue, readConfig, setConfigValue, showSystemEnabled, writeConfig } from './io';
import {
  PROJECT_CONFIG_FILE,
  readContext,
  readContextWikis,
  readProjectConfig,
  readProtectedProjectConfig,
  readSiteConfig,
  resolveProjectWiki,
  seedProjectHome,
  setContextWikis,
  type ReadProtectedConfigOptions,
} from '../project';
import type { Config, ProjectConfig, ProjectContext, SiteConfig, WikiEntry } from '../types';

// types -----------------------------------------------------------------------

export interface ConfigServiceDeps extends BaseServiceDeps {
  readonly resolveHome: () => string;
  readonly runner: CommandRunner;
}

export interface ConfigServiceApi {
  readonly projectConfigFile: string;
  readHomeConfig(home?: string): Promise<Config>;
  writeHomeConfig(config: Config, home?: string): Promise<void>;
  getValue(key: string): Promise<string | undefined>;
  setValue(key: string, value: string): Promise<void>;
  clearValue(key: string): Promise<void>;
  isShowSystemEnabled(): Promise<boolean>;
  readProjectConfig(dir: string): Promise<ProjectConfig | undefined>;
  readProtectedProjectConfig(
    repoRoot: string,
    opts?: Omit<ReadProtectedConfigOptions, 'runner'>,
  ): Promise<ProjectConfig | undefined>;
  readContext(dir: string): Promise<ProjectContext | undefined>;
  readContextWikis(dir: string): Promise<string[]>;
  setContextWikis(dir: string, wikis: string[], paths?: string[]): Promise<string>;
  resolveProjectWiki(dir: string): Promise<WikiEntry | undefined>;
  readSiteConfig(dir: string): Promise<SiteConfig>;
  seedProjectHome(dir: string): Promise<{ home: string; wiki: WikiEntry }>;
}

// api -------------------------------------------------------------------------

export const ConfigService = defineService<ConfigServiceDeps, ConfigServiceApi>({
  name: 'config',
  defaults: () => ({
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

    getValue: (key) => getConfigValue(key, deps.resolveHome()),

    async setValue(key, value) {
      await setConfigValue(key, value, deps.resolveHome());
      logger.debug('config.key.set', { key });
    },

    async clearValue(key) {
      await clearConfigValue(key, deps.resolveHome());
      logger.debug('config.key.cleared', { key });
    },

    isShowSystemEnabled: () => showSystemEnabled(deps.resolveHome()),
    readProjectConfig: (dir) => readProjectConfig(dir),

    async readProtectedProjectConfig(repoRoot, opts) {
      const cfg = await readProtectedProjectConfig(repoRoot, { ...opts, runner: deps.runner });
      logger.debug('config.project.protected_read', {
        repoRoot,
        hasPolicy: Boolean(cfg?.contributions),
        mode: cfg?.contributions?.mode,
      });
      return cfg;
    },

    readContext: (dir) => readContext(dir),
    readContextWikis: (dir) => readContextWikis(dir),
    setContextWikis: (dir, wikis, paths) => setContextWikis(dir, wikis, paths),
    resolveProjectWiki: (dir) => resolveProjectWiki(dir),
    readSiteConfig: (dir) => readSiteConfig(dir),
    seedProjectHome: (dir) => seedProjectHome(dir),
  }),
});

// helpers ---------------------------------------------------------------------

function defaultHome(): string {
  const override = process.env.DIFFWIKI_HOME;
  return override && override.length > 0 ? override : path.join(os.homedir(), '.diffwiki');
}
