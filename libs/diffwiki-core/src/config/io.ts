/**
 * File I/O for `~/.diffwiki/config.json`.
 *
 * @module
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { atomicWriteFile } from '@diffwiki/tsutils/server/fsx';
import { WikiNotFoundError } from '../errors';
import { NATIVE_ENGINE, type Config } from '../types';
import { assertMutableConfigKey, KNOWN_SEARCH_ENGINES, parseHomeConfig } from './schema';

// api -------------------------------------------------------------------------

export { atomicWriteFile };

export async function readConfig(home = defaultHome()): Promise<Config> {
  try {
    return parseHomeConfig(JSON.parse(await fs.readFile(path.join(home, 'config.json'), 'utf8')));
  } catch (err) {
    if (isMissing(err)) return {};
    throw err;
  }
}

export async function writeConfig(config: Config, home = defaultHome()): Promise<void> {
  await atomicWriteFile(path.join(home, 'config.json'), `${JSON.stringify(config, null, 2)}\n`);
}

export async function setConfigValue(key: string, value: string, home = defaultHome()): Promise<void> {
  assertMutableConfigKey(key);
  if (key === 'defaultWiki') {
    if (!(await hasRegisteredWiki(home, value))) {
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
  const config = (await readConfig(home)) as Record<string, unknown>;
  config[key] = value;
  await writeConfig(config as Config, home);
}

export async function clearConfigValue(key: string, home = defaultHome()): Promise<void> {
  assertMutableConfigKey(key);
  const config = (await readConfig(home)) as Record<string, unknown>;
  if (!(key in config)) return;
  delete config[key];
  await writeConfig(config as Config, home);
}

export async function getConfigValue(key: string, home = defaultHome()): Promise<string | undefined> {
  const config = (await readConfig(home)) as Record<string, unknown>;
  const value = config[key];
  return typeof value === 'string' ? value : undefined;
}

/** Whether system-audience content should be shown (config `showSystem` set to true or "true"). */
export async function showSystemEnabled(home = defaultHome()): Promise<boolean> {
  const config = (await readConfig(home)) as Record<string, unknown>;
  return config.showSystem === true || config.showSystem === 'true';
}

// helpers ---------------------------------------------------------------------

function defaultHome(): string {
  const override = process.env.DIFFWIKI_HOME;
  return override && override.length > 0 ? override : path.join(os.homedir(), '.diffwiki');
}

async function hasRegisteredWiki(home: string, slug: string): Promise<boolean> {
  try {
    const raw = JSON.parse(await fs.readFile(path.join(home, 'wikis.json'), 'utf8')) as {
      wikis?: Array<{ slug?: string }>;
    };
    return Array.isArray(raw.wikis) && raw.wikis.some((w) => w.slug === slug);
  } catch (err) {
    if (isMissing(err)) return false;
    throw err;
  }
}

function isMissing(err: unknown): boolean {
  return (err as NodeJS.ErrnoException)?.code === 'ENOENT';
}
