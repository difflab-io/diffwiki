import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveHome } from './paths';
import { findCollection } from './collections';
import { CollectionNotFoundError, DiffwikiError } from './errors';
import { listEnabledPlugins } from './plugins/registry';
import { NATIVE_ENGINE } from './types';
import type { Config } from './types';

// types -----------------------------------------------------------------------

const RESERVED_CONFIG_KEYS = new Set(['version', 'appliedMigrations', 'assetChecksums']);

// api -------------------------------------------------------------------------

/** Write a file atomically via a sibling temp file and rename. */
export async function atomicWriteFile(targetPath: string, content: string): Promise<void> {
  const dir = path.dirname(targetPath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = path.join(
    dir,
    `.${path.basename(targetPath)}.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`,
  );
  try {
    await fs.writeFile(tmpPath, content, 'utf8');
    await fs.rename(tmpPath, targetPath);
  } catch (err) {
    await fs.rm(tmpPath, { force: true }).catch(() => undefined);
    throw err;
  }
}

export async function readConfig(home = resolveHome()): Promise<Config> {
  try {
    return JSON.parse(await fs.readFile(path.join(home, 'config.json'), 'utf8')) as Config;
  } catch (err) {
    if (isMissing(err)) return {};
    throw err;
  }
}

export async function writeConfig(config: Config, home = resolveHome()): Promise<void> {
  await atomicWriteFile(path.join(home, 'config.json'), `${JSON.stringify(config, null, 2)}\n`);
}

export async function setConfigValue(key: string, value: string): Promise<void> {
  if (RESERVED_CONFIG_KEYS.has(key)) {
    throw new DiffwikiError(`config key "${key}" is managed internally by diffwiki`);
  }
  // Fail fast: a defaultCollection must point at a registered collection, otherwise the
  // mistake only surfaces later at `add` time (or via `doctor`).
  if (key === 'defaultCollection' && !(await findCollection(value))) {
    throw new CollectionNotFoundError(value);
  }
  // defaultSearch is stored unconditionally (a user may set the default before installing
  // the plugin, and `native` is always a safe runtime fallback), but we warn when it names
  // an engine that is neither `native` nor a currently-enabled plugin.
  if (key === 'defaultSearch') {
    const engine = value.split(':')[0];
    if (engine !== NATIVE_ENGINE) {
      const enabled = await listEnabledPlugins('search');
      if (!enabled.some((p) => p.name === engine)) {
        console.warn(
          `! defaultSearch "${value}" names an engine that is not installed/enabled — native will be used until it is`,
        );
      }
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

function isMissing(err: unknown): boolean {
  return (err as NodeJS.ErrnoException)?.code === 'ENOENT';
}
