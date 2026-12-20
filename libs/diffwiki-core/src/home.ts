import fs from 'node:fs/promises';
import { readConfig, writeConfig } from './config';
import { assertHomeCurrent, compareSemver, resolveTargetVersion } from './migrate';
import { collectionsDir, pluginsDir, registryPath, resolveHome, templatesDir } from './paths';

// api -------------------------------------------------------------------------

/**
 * Initialize the global diffwiki home (`~/.diffwiki` or `DIFFWIKI_HOME`).
 * Guards against pending migrations or newer home versions first so older data
 * is never silently overwritten with an empty home. Stamps `config.json`
 * `version` when absent or behind the target version with no pending scripts.
 */
export async function ensureHome(opts?: { cliVersion?: string }): Promise<void> {
  const home = resolveHome();
  const targetVersion = resolveTargetVersion(opts?.cliVersion);
  const status = await assertHomeCurrent({ home, targetVersion });

  await fs.mkdir(home, { recursive: true });
  await Promise.all([
    fs.mkdir(collectionsDir(), { recursive: true }),
    fs.mkdir(pluginsDir(), { recursive: true }),
    fs.mkdir(templatesDir(), { recursive: true }),
  ]);
  await seedIfAbsent(registryPath(), () => `${JSON.stringify({ version: 1, collections: [] }, null, 2)}\n`);

  const config = await readConfig(home);
  const needsStamp = !config.version || compareSemver(config.version, status.targetVersion) < 0;
  if (needsStamp) {
    await writeConfig({ ...config, version: status.targetVersion }, home);
  }
}

// helpers ---------------------------------------------------------------------

/** Write `contents()` to `file` only when the file does not yet exist. Atomic
 * (O_EXCL) so two concurrent first invocations cannot both write the same file. */
async function seedIfAbsent(file: string, contents: () => string): Promise<void> {
  try {
    await fs.writeFile(file, contents(), { encoding: 'utf8', flag: 'wx' });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
  }
}
