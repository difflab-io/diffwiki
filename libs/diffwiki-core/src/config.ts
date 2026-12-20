import fs from 'node:fs/promises';
import { atomicWriteFile } from '@diffwiki/tsutils/server/fsx';
import { DiffwikiError, WikiNotFoundError } from './errors';
import { configPath, resolveHome } from './paths';
import { readRegistry } from './registry';
import { NATIVE_ENGINE } from './types';
import type { Config } from './types';

// api -------------------------------------------------------------------------

export { atomicWriteFile };

export async function readConfig(home = resolveHome()): Promise<Config> {
  try {
    return JSON.parse(await fs.readFile(configPath(home), 'utf8')) as Config;
  } catch (err) {
    if (isMissing(err)) return {};
    throw err;
  }
}

export async function writeConfig(config: Config, home = resolveHome()): Promise<void> {
  await atomicWriteFile(configPath(home), `${JSON.stringify(config, null, 2)}\n`);
}

export async function setConfigValue(key: string, value: string): Promise<void> {
  if (RESERVED_CONFIG_KEYS.has(key)) {
    throw new DiffwikiError(`config key "${key}" is managed internally by diffwiki`);
  }
  if (key === 'defaultWiki') {
    const registry = await readRegistry();
    if (!registry.wikis.some((w) => w.slug === value)) {
      throw new WikiNotFoundError(value);
    }
  }
  if (key === 'defaultSearch') {
    const engine = value.split(':')[0].toLowerCase();
    if (engine !== NATIVE_ENGINE && !KNOWN_SEARCH_ENGINES.has(engine)) {
      console.warn(
        `! defaultSearch "${value}" is not a built-in search engine (native, ripgrep, qmd) — native will be used`,
      );
    }
  }
  const config = (await readConfig()) as Record<string, unknown>;
  config[key] = value;
  await writeConfig(config as Config);
}

export async function clearConfigValue(key: string): Promise<void> {
  if (RESERVED_CONFIG_KEYS.has(key)) {
    throw new DiffwikiError(`config key "${key}" is managed internally by diffwiki`);
  }
  const config = (await readConfig()) as Record<string, unknown>;
  if (!(key in config)) return;
  delete config[key];
  await writeConfig(config as Config);
}

export async function getConfigValue(key: string): Promise<string | undefined> {
  const config = (await readConfig()) as Record<string, unknown>;
  const value = config[key];
  return typeof value === 'string' ? value : undefined;
}

/** Whether system-audience content should be shown (config `showSystem` set to true or "true"). */
export async function showSystemEnabled(): Promise<boolean> {
  const config = (await readConfig()) as Record<string, unknown>;
  return config.showSystem === true || config.showSystem === 'true';
}

// helpers ---------------------------------------------------------------------

const RESERVED_CONFIG_KEYS = new Set(['version', 'appliedMigrations', 'assetChecksums']);
const KNOWN_SEARCH_ENGINES = new Set(['native', 'ripgrep', 'qmd', 'diffwiki-ripgrep', 'diffwiki-qmd']);

function isMissing(err: unknown): boolean {
  return (err as NodeJS.ErrnoException)?.code === 'ENOENT';
}
