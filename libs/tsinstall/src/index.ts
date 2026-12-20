/**
 * Package-manager-agnostic TypeScript/JS CLI installation, shim discovery, and
 * target-binary re-exec helpers.
 *
 * Local-only private library isolating Node/Bun/pnpm/mise installation plumbing
 * away from CLI command orchestration.
 *
 * @module
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isExecutable, safeRealpath } from '@diffwiki/tsutils/server/fsx';
import { hasCommand, runCommand, splitCommand } from '@diffwiki/tsutils/server/processx';

// types -----------------------------------------------------------------------

export type InstallMethod = 'npm-global' | 'pnpm-global' | 'bun-global' | 'workspace-local' | 'npx-ephemeral';

export interface ShimEntry {
  path: string;
  realPath: string;
  version?: string;
}

export interface ShimReport {
  activePath?: string;
  installations: ShimEntry[];
  conflicts: ShimEntry[];
}

export interface DetectShimsOptions {
  /** Expected package.json `name` for fast version lookup without spawning the binary. */
  pkgName?: string;
  pathEnv?: string;
  scanOnlyPath?: boolean;
  extraEnv?: NodeJS.ProcessEnv;
}

export interface InstallPackageOptions {
  pkgName: string;
  target?: string;
  method?: InstallMethod;
  dryRun?: boolean;
  customInstallCmd?: string;
  localInstallHint?: string;
}

export interface InstallPackageResult {
  method: InstallMethod;
  command?: string[];
  executed: boolean;
  reshimmed?: boolean;
  skippedReason?: string;
  warnings: string[];
}

// api -------------------------------------------------------------------------

/** Detect how the currently running TypeScript CLI script was installed. */
export function detectInstallMethod(execScriptPath = process.argv[1] ?? '', workspaceMarker?: string): InstallMethod {
  const normalized = execScriptPath.replace(/\\/g, '/');
  if (workspaceMarker && normalized.includes(workspaceMarker)) return 'workspace-local';
  if (normalized.includes('/_npx/') || normalized.includes('/.npm/_npx/')) return 'npx-ephemeral';
  if (normalized.includes('/pnpm/') || normalized.includes('/.local/share/pnpm/')) return 'pnpm-global';
  if (normalized.includes('/.bun/')) return 'bun-global';
  return 'npm-global';
}

/** Build the global install argv for a supported JS/TS package manager (`npm`, `pnpm`, `bun`). */
export function buildInstallCommand(method: InstallMethod, pkgName: string, target = 'latest'): string[] {
  const spec = `${pkgName}@${target}`;
  if (method === 'pnpm-global') return ['pnpm', 'add', '-g', spec];
  if (method === 'bun-global') return ['bun', 'add', '-g', spec];
  return ['npm', 'install', '-g', spec];
}

/**
 * Scan PATH (plus standard Node/Bun version-manager bin dirs unless `scanOnlyPath`)
 * for executables named `binName` and report conflicting installations.
 */
export async function detectBinaryShims(binName: string, opts: DetectShimsOptions = {}): Promise<ShimReport> {
  const pathEnv = opts.pathEnv ?? process.env.PATH ?? '';
  const pathDirs = new Set<string>(pathEnv.split(path.delimiter).filter(Boolean));
  const dirs = new Set<string>(pathDirs);

  if (!opts.scanOnlyPath) {
    for (const extra of await discoverManagerBinDirs()) {
      dirs.add(extra);
    }
  }

  const exeName = process.platform === 'win32' ? `${binName}.cmd` : binName;
  const candidates: Array<{ path: string; realPath: string }> = [];
  const seenRealPaths = new Set<string>();
  let activePath: string | undefined;

  for (const dir of dirs) {
    const candidate = path.join(dir, exeName);
    if (!(await isExecutable(candidate))) continue;
    if (!activePath && pathDirs.has(dir)) activePath = candidate;
    const realPath = await safeRealpath(candidate);
    if (seenRealPaths.has(realPath)) continue;
    seenRealPaths.add(realPath);
    candidates.push({ path: candidate, realPath });
  }

  const installations: ShimEntry[] = await Promise.all(
    candidates.map(async ({ path: binPath, realPath }) => ({
      path: binPath,
      realPath,
      version: await probeBinaryVersion(binPath, realPath, opts.pkgName, opts.extraEnv),
    })),
  );
  const conflicts = installations.length > 1 ? installations : [];
  return { activePath, installations, conflicts };
}

/** Install or upgrade a global JS/TS CLI package and run `mise reshim` when applicable. */
export async function installGlobalPackage(opts: InstallPackageOptions): Promise<InstallPackageResult> {
  const method = opts.method ?? detectInstallMethod();
  const target = opts.target || 'latest';
  const warnings: string[] = [];

  if (!opts.customInstallCmd && (method === 'workspace-local' || method === 'npx-ephemeral')) {
    const hint =
      method === 'workspace-local'
        ? (opts.localInstallHint ?? `npm install -g ${opts.pkgName}@${target}`)
        : `npm install -g ${opts.pkgName}@${target}`;
    warnings.push(`running from ${method}; skipped global package install (install with: ${hint})`);
    return { method, executed: false, skippedReason: `running from ${method}`, warnings };
  }

  const command = opts.customInstallCmd
    ? splitCommand(opts.customInstallCmd)
    : buildInstallCommand(method, opts.pkgName, target);

  if (opts.dryRun) {
    return { method, command, executed: false, skippedReason: 'dry-run', warnings };
  }

  await runCommand(command[0], command.slice(1));
  const reshimmed = await maybeReshim(Boolean(opts.customInstallCmd), warnings);
  return { method, command, executed: true, reshimmed, warnings };
}

/** Re-execute a newly installed CLI binary and parse its JSON stdout payload. */
export async function reExecJsonBinary<T>(binPath: string, args: readonly string[]): Promise<T> {
  const isJs = binPath.endsWith('.js') || binPath.endsWith('.mjs');
  const cmd = isJs ? process.execPath : binPath;
  const argv = isJs ? [binPath, ...args] : [...args];
  const { stdout } = await runCommand(cmd, argv, { timeoutMs: 60_000 });
  return JSON.parse(stdout.trim()) as T;
}

// helpers ---------------------------------------------------------------------

async function maybeReshim(skipCustom: boolean, warnings: string[]): Promise<boolean> {
  if (skipCustom || !(await hasCommand('mise'))) return false;
  try {
    await runCommand('mise', ['reshim'], { timeoutMs: 30_000 });
    return true;
  } catch {
    warnings.push('mise reshim failed; run `mise reshim` manually if the old binary stays on PATH');
    return false;
  }
}

async function probeBinaryVersion(
  binPath: string,
  realPath: string,
  pkgName?: string,
  extraEnv?: NodeJS.ProcessEnv,
): Promise<string | undefined> {
  const fromPkg = await readPackageJsonVersion(realPath, pkgName);
  if (fromPkg) return fromPkg;
  try {
    const { stdout } = await runCommand(binPath, ['--version'], {
      env: { ...process.env, ...extraEnv },
      timeoutMs: 1500,
    });
    const trimmed = stdout.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  } catch {
    return undefined;
  }
}

async function readPackageJsonVersion(realPath: string, pkgName?: string): Promise<string | undefined> {
  for (const rel of ['../package.json', 'package.json']) {
    try {
      const pkgPath = path.resolve(path.dirname(realPath), rel);
      const parsed = JSON.parse(await fs.readFile(pkgPath, 'utf8')) as { name?: string; version?: string };
      if ((!pkgName || parsed.name === pkgName) && typeof parsed.version === 'string' && parsed.version.length > 0) {
        return parsed.version;
      }
    } catch {
      /* fall through */
    }
  }
  return undefined;
}

async function discoverManagerBinDirs(): Promise<string[]> {
  const home = os.homedir();
  const candidates = [
    path.join(home, '.volta', 'bin'),
    path.join(home, '.bun', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ];
  for (const versionsRoot of [
    path.join(home, '.local', 'share', 'mise', 'installs', 'node'),
    path.join(home, '.nvm', 'versions', 'node'),
  ]) {
    try {
      for (const entry of await fs.readdir(versionsRoot, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          candidates.push(path.join(versionsRoot, entry.name, 'bin'));
        }
      }
    } catch {
      /* directory absent */
    }
  }
  return candidates;
}
