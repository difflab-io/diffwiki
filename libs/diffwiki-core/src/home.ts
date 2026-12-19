import fs from 'node:fs/promises';
import { readConfig, writeConfig } from './config';
import { assertHomeCurrent, compareSemver, resolveTargetVersion } from './migrate';
import {
  legacyCollectionsDir,
  legacyRegistryPath,
  logsDir,
  pluginsDir,
  resolveHome,
  templatesDir,
  wikisDir,
  wikisRegistryPath,
} from './paths';

// types -----------------------------------------------------------------------

export interface EnsureHomeOptions {
  cliVersion?: string;
}

// api -------------------------------------------------------------------------

/**
 * True when `home` still has a v1 layout (`registry.json` or non-empty `collections/`)
 * and has not yet been migrated to `wikis.json`.
 */
export async function detectLegacyLayout(home = resolveHome()): Promise<boolean> {
  if (await pathExists(wikisRegistryPath(home))) return false;
  if (await pathExists(legacyRegistryPath(home))) return true;
  return hasNonEmptyDir(legacyCollectionsDir(home));
}

/**
 * Initialize the global diffwiki home (`~/.diffwiki` or `DIFFWIKI_HOME`).
 * Guards against pending migrations or newer home versions first so older data
 * is never silently overwritten with an empty home. Stamps `config.json`
 * `version` when absent or behind the target version with no pending scripts.
 */
export async function ensureHome(opts?: EnsureHomeOptions): Promise<void> {
  const home = resolveHome();
  const targetVersion = resolveTargetVersion(opts?.cliVersion);
  const status = await assertHomeCurrent({ home, targetVersion });

  await fs.mkdir(home, { recursive: true });
  await Promise.all([
    fs.mkdir(wikisDir(home), { recursive: true }),
    fs.mkdir(pluginsDir(home), { recursive: true }),
    fs.mkdir(templatesDir(home), { recursive: true }),
    fs.mkdir(logsDir(home), { recursive: true }),
  ]);
  await seedIfAbsent(wikisRegistryPath(home), () => `${JSON.stringify({ version: 2, wikis: [] }, null, 2)}\n`);

  const config = await readConfig(home);
  const needsStamp = !config.version || compareSemver(config.version, status.targetVersion) < 0;
  if (needsStamp) {
    await writeConfig({ ...config, version: status.targetVersion }, home);
  }
}

// helpers ---------------------------------------------------------------------

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function hasNonEmptyDir(dir: string): Promise<boolean> {
  try {
    const entries = await fs.readdir(dir);
    return entries.some((name) => !name.startsWith('.'));
  } catch {
    return false;
  }
}

/** Write `contents()` to `file` only when the file does not yet exist (O_EXCL). */
async function seedIfAbsent(file: string, contents: () => string): Promise<void> {
  try {
    await fs.writeFile(file, contents(), { encoding: 'utf8', flag: 'wx' });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
  }
}
