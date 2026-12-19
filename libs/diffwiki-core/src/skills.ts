/**
 * Installed `dw-*` agent skill discovery and non-destructive refresh.
 *
 * Only refreshes `dw-*` skill folders that already exist in discovered agent
 * skill roots. Stores portable SHA-256 baselines (`skills/<skill>/<file>`) in
 * `~/.diffwiki/config.json` (`assetChecksums`) so user customizations are never
 * overwritten unless `--force` is passed.
 *
 * @module
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readConfig, writeConfig } from './config';
import type { AssetBaseline, AssetRefreshResult } from './types';

// types -----------------------------------------------------------------------

export interface InstalledSkillDir {
  /** Skill folder name (e.g. "dw-init"). */
  name: string;
  /** Parent skills root directory. */
  root: string;
  /** Absolute path to the installed skill folder. */
  dir: string;
}

export interface RefreshSkillsOptions {
  dryRun?: boolean;
  force?: boolean;
  cliVersion?: string;
  roots?: string[];
}

// api -------------------------------------------------------------------------

/** Default agent skill directories scanned when `DIFFWIKI_SKILLS_DIRS` is unset. */
export function defaultSkillRoots(): string[] {
  const home = os.homedir();
  return [
    path.join(home, '.agents', 'skills'),
    path.join(home, '.claude', 'skills'),
    path.join(home, '.codex', 'skills'),
    path.join(home, '.cursor', 'skills'),
    path.join(home, '.gemini', 'skills'),
  ];
}

/** Discover already-installed `dw-*` skill directories across configured roots. */
export async function discoverSkillDirs(roots?: string[]): Promise<InstalledSkillDir[]> {
  const searchRoots = resolveSkillRoots(roots);
  const found: InstalledSkillDir[] = [];
  const seenDirs = new Set<string>();

  for (const root of searchRoots) {
    let entries;
    try {
      entries = await fs.readdir(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.name.startsWith('dw-')) continue;
      const dir = path.join(root, entry.name);
      if (!(await isDirectory(dir))) continue;
      const real = await safeRealpath(dir);
      if (seenDirs.has(real)) continue;
      seenDirs.add(real);
      found.push({ name: entry.name, root, dir });
    }
  }

  return found.sort((a, b) => a.dir.localeCompare(b.dir));
}

/**
 * Refresh already-installed `dw-*` skills from `bundledSkillsDir` without
 * overwriting user-edited files (unless `force: true`). Never installs skills
 * that are not already present.
 */
export async function refreshSkills(
  bundledSkillsDir: string,
  opts: RefreshSkillsOptions = {},
): Promise<AssetRefreshResult> {
  const dryRun = Boolean(opts.dryRun);
  const force = Boolean(opts.force);
  const installed = await discoverSkillDirs(opts.roots);

  if (installed.length === 0) {
    return { seeded: [], updated: [], unchanged: [], keptCustom: [], dirs: [] };
  }

  const config = await readConfig();
  const checksums: Record<string, AssetBaseline> = { ...(config.assetChecksums ?? {}) };
  let checksumsChanged = false;

  const seeded: string[] = [];
  const updated: string[] = [];
  const unchanged: string[] = [];
  const keptCustom: string[] = [];
  const dirs: string[] = [];

  for (const skill of installed) {
    const bundledDir = path.join(bundledSkillsDir, skill.name);
    if (!(await isDirectory(bundledDir))) continue;
    dirs.push(skill.dir);

    const relFiles = await listRelativeFiles(bundledDir);
    for (const relPosix of relFiles) {
      const key = `skills/${skill.name}/${relPosix}`;
      const label = `${skill.name}/${relPosix}`;
      const srcBuf = await fs.readFile(path.join(bundledDir, ...relPosix.split('/')));
      const srcHash = sha256Buffer(srcBuf);
      const dest = path.join(skill.dir, ...relPosix.split('/'));
      const destBuf = await readFileOrNull(dest);

      if (destBuf === null) {
        seeded.push(label);
        if (!dryRun) {
          await fs.mkdir(path.dirname(dest), { recursive: true });
          await fs.writeFile(dest, srcBuf);
          checksums[key] = baseline(srcHash, opts.cliVersion);
          checksumsChanged = true;
        }
        continue;
      }

      const destHash = sha256Buffer(destBuf);
      if (destHash === srcHash) {
        unchanged.push(label);
        if (!dryRun && checksums[key]?.sha256 !== srcHash) {
          checksums[key] = baseline(srcHash, opts.cliVersion);
          checksumsChanged = true;
        }
        continue;
      }

      const savedHash = checksums[key]?.sha256;
      if (force || (savedHash && destHash === savedHash)) {
        updated.push(label);
        if (!dryRun) {
          await fs.mkdir(path.dirname(dest), { recursive: true });
          await fs.writeFile(dest, srcBuf);
          checksums[key] = baseline(srcHash, opts.cliVersion);
          checksumsChanged = true;
        }
        continue;
      }

      keptCustom.push(label);
    }
  }

  if (!dryRun && checksumsChanged) {
    await writeConfig({ ...config, assetChecksums: checksums });
  }

  return { seeded, updated, unchanged, keptCustom, dirs };
}

/** Read-only check for outdated files inside already-installed `dw-*` skills. */
export async function inspectSkillDrift(
  bundledSkillsDir: string,
  opts?: { roots?: string[] },
): Promise<AssetRefreshResult> {
  return refreshSkills(bundledSkillsDir, { dryRun: true, roots: opts?.roots });
}

// helpers ---------------------------------------------------------------------

function resolveSkillRoots(explicit?: string[]): string[] {
  if (explicit) return explicit;
  const env = process.env.DIFFWIKI_SKILLS_DIRS;
  if (env !== undefined) {
    return env
      .split(path.delimiter)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return defaultSkillRoots();
}

function sha256Buffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function baseline(sha256: string, cliVersion?: string): AssetBaseline {
  return {
    sha256,
    ...(cliVersion ? { cliVersion } : {}),
    updatedAt: new Date().toISOString(),
  };
}

async function isDirectory(target: string): Promise<boolean> {
  try {
    return (await fs.stat(target)).isDirectory();
  } catch {
    return false;
  }
}

async function safeRealpath(target: string): Promise<string> {
  try {
    return await fs.realpath(target);
  } catch {
    return path.resolve(target);
  }
}

async function listRelativeFiles(root: string, prefix = ''): Promise<string[]> {
  const entries = await fs.readdir(root, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listRelativeFiles(full, rel)));
    } else if (entry.isFile()) {
      files.push(rel);
    }
  }
  return files.sort();
}

async function readFileOrNull(filePath: string): Promise<Buffer | null> {
  try {
    return await fs.readFile(filePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}
