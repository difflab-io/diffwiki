import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  detectHomeVersionStatus,
  getLogger,
  inspectSkillDrift,
  inspectTemplateDrift,
  refreshSkills,
  refreshTemplates,
  resolveHome,
  resolveTargetVersion,
  runMigrations,
  type AssetRefreshResult,
  type HomeVersionStatus,
  type MigrationRunResult,
} from 'diffwiki-core';
import { inspectUiServer, reconcileUiServer, type UiInspection, type UiReconcileResult } from './ui-server';
import { version as cliVersion } from './version';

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

export interface InstallStepReport {
  method: InstallMethod;
  command?: string[];
  executed: boolean;
  reshimmed?: boolean;
  reExecutedBin?: string;
  skippedReason?: string;
}

export interface UpdateOptions {
  check?: boolean;
  skipInstall?: boolean;
  migrateOnly?: boolean;
  targetVersion?: string;
  dryRun?: boolean;
  restartUi?: boolean;
  refreshTemplates?: boolean;
  refreshSkills?: boolean;
  forceTemplates?: boolean;
  forceSkills?: boolean;
  bundledTemplatesDir: string;
  bundledSkillsDir: string;
}

export interface UpdateReport {
  mode: 'check' | 'migrate-only' | 'skip-install' | 'full';
  dryRun: boolean;
  cliVersion: string;
  home: string;
  install?: InstallStepReport;
  homeStatus?: HomeVersionStatus;
  migrations?: MigrationRunResult;
  ui?: UiReconcileResult | { inspection: UiInspection };
  templates?: AssetRefreshResult;
  skills?: AssetRefreshResult;
  shims?: ShimReport;
  warnings: string[];
}

// api -------------------------------------------------------------------------

const execFileAsync = promisify(execFile);
const log = getLogger('update');

/** Resolve bundled `dist/skills` (or repo `skills/` fallback in dev). */
export function bundledSkillsDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const distSkills = path.resolve(here, 'skills');
  return distSkills;
}

/** Detect how the currently running `diffwiki` CLI was installed. */
export function detectInstallMethod(execScriptPath = process.argv[1] ?? ''): InstallMethod {
  const normalized = execScriptPath.replace(/\\/g, '/');
  if (normalized.includes('/apps/diffwiki/dist/bin.js')) return 'workspace-local';
  if (normalized.includes('/_npx/') || normalized.includes('/.npm/_npx/')) return 'npx-ephemeral';
  if (normalized.includes('/pnpm/') || normalized.includes('/.local/share/pnpm/')) return 'pnpm-global';
  if (normalized.includes('/.bun/')) return 'bun-global';
  return 'npm-global';
}

/**
 * Scan PATH plus standard Node version manager bin directories for `diffwiki`
 * executables and flag conflicting installations.
 */
export async function detectShims(opts?: { pathEnv?: string; scanOnlyPath?: boolean }): Promise<ShimReport> {
  const pathEnv = opts?.pathEnv ?? process.env.PATH ?? '';
  const scanOnlyPath = opts?.scanOnlyPath ?? process.env.DIFFWIKI_SHIM_SCAN_ONLY_PATH === '1';
  const pathDirs = new Set<string>(pathEnv.split(path.delimiter).filter(Boolean));
  const dirs = new Set<string>(pathDirs);

  if (!scanOnlyPath) {
    for (const extra of await discoverManagerBinDirs()) {
      dirs.add(extra);
    }
  }

  const binName = process.platform === 'win32' ? 'diffwiki.cmd' : 'diffwiki';
  const candidates: Array<{ path: string; realPath: string }> = [];
  const seenRealPaths = new Set<string>();
  let activePath: string | undefined;

  for (const dir of dirs) {
    const candidate = path.join(dir, binName);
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
      version: await probeBinaryVersion(binPath, realPath),
    })),
  );
  const conflicts = installations.length > 1 ? installations : [];
  log.debug('scanned shims', { activePath, count: installations.length, conflictCount: conflicts.length });
  return { activePath, installations, conflicts };
}

/** Execute `diffwiki update` across `--check`, `--migrate-only`, `--skip-install`, and full self-update modes. */
export async function runUpdate(opts: UpdateOptions): Promise<UpdateReport> {
  const home = resolveHome();
  const dryRun = Boolean(opts.dryRun);
  const warnings: string[] = [];

  if (opts.migrateOnly) {
    const migrations = await runMigrations({ home, dryRun, targetVersion: resolveTargetVersion(cliVersion) });
    return {
      mode: 'migrate-only',
      dryRun,
      cliVersion,
      home,
      migrations,
      warnings: [...migrations.warnings],
    };
  }

  if (opts.check) {
    const [homeStatus, uiInspection, templates, skills, shims] = await Promise.all([
      detectHomeVersionStatus({ home, targetVersion: resolveTargetVersion(cliVersion) }),
      inspectUiServer(cliVersion, home),
      inspectTemplateDrift(opts.bundledTemplatesDir),
      inspectSkillDrift(opts.bundledSkillsDir),
      detectShims(),
    ]);
    return {
      mode: 'check',
      dryRun: true,
      cliVersion,
      home,
      homeStatus,
      ui: { inspection: uiInspection },
      templates,
      skills,
      shims,
      warnings,
    };
  }

  if (opts.skipInstall) {
    return runPostInstallTasks({ ...opts, home, dryRun, mode: 'skip-install' });
  }

  return executeFullUpdate({ ...opts, home, dryRun });
}

// helpers ---------------------------------------------------------------------

async function executeFullUpdate(opts: UpdateOptions & { home: string; dryRun: boolean }): Promise<UpdateReport> {
  const { home, dryRun } = opts;
  const warnings: string[] = [];
  const method = detectInstallMethod();
  const target = opts.targetVersion || 'latest';
  const customInstallCmd = process.env.DIFFWIKI_UPDATE_INSTALL_CMD;

  if (!customInstallCmd && (method === 'workspace-local' || method === 'npx-ephemeral')) {
    const hint = method === 'workspace-local' ? 'mise run install:local' : `npm install -g diffwiki@${target}`;
    warnings.push(`running from ${method}; skipped global package install (install with: ${hint})`);
    const localReport = await runPostInstallTasks({ ...opts, home, dryRun, mode: 'full' });
    return {
      ...localReport,
      install: { method, executed: false, skippedReason: `running from ${method}` },
      warnings: [...warnings, ...localReport.warnings],
    };
  }

  const installArgv = customInstallCmd ? splitCommand(customInstallCmd) : buildInstallCommand(method, target);
  log.debug('running package installer', { method, command: installArgv, dryRun });

  if (dryRun) {
    const preview = await runPostInstallTasks({ ...opts, home, dryRun: true, mode: 'full' });
    return {
      ...preview,
      install: { method, command: installArgv, executed: false, skippedReason: 'dry-run' },
      warnings: [...warnings, ...preview.warnings],
    };
  }

  await runExternal(installArgv[0], installArgv.slice(1));
  const reshimmed = await maybeReshim(Boolean(customInstallCmd), warnings);
  const nextBin = await resolveReExecBinary();
  if (!nextBin) {
    warnings.push('could not locate newly installed diffwiki binary; running post-install tasks in current process');
    const fallback = await runPostInstallTasks({ ...opts, home, dryRun: false, mode: 'full' });
    return {
      ...fallback,
      install: { method, command: installArgv, executed: true, reshimmed },
      warnings: [...warnings, ...fallback.warnings],
    };
  }

  const childArgs = buildSkipInstallArgs(opts);
  log.debug('re-executing newly installed binary', { nextBin, args: childArgs });
  const childReport = await execReExecBinary(nextBin, childArgs);
  return {
    ...childReport,
    mode: 'full',
    install: {
      method,
      command: installArgv,
      executed: true,
      reshimmed,
      reExecutedBin: nextBin,
    },
    warnings: [...warnings, ...(childReport.warnings ?? [])],
  };
}

async function maybeReshim(skipCustom: boolean, warnings: string[]): Promise<boolean> {
  if (skipCustom || !(await hasCommand('mise'))) return false;
  try {
    await runExternal('mise', ['reshim']);
    return true;
  } catch {
    warnings.push('mise reshim failed; run `mise reshim` manually if the old binary stays on PATH');
    return false;
  }
}

async function runPostInstallTasks(
  opts: UpdateOptions & { home: string; dryRun: boolean; mode: 'skip-install' | 'full' },
): Promise<UpdateReport> {
  const warnings: string[] = [];
  const migrations = await runMigrations({
    home: opts.home,
    dryRun: opts.dryRun,
    targetVersion: resolveTargetVersion(cliVersion),
  });
  warnings.push(...migrations.warnings);

  const ui = await reconcileUiServer({
    expectedVersion: cliVersion,
    expectedHome: opts.home,
    restart: opts.restartUi ?? true,
    dryRun: opts.dryRun,
  });
  if (ui.error) warnings.push(ui.error);

  const templates =
    opts.refreshTemplates === false
      ? undefined
      : await refreshTemplates(opts.bundledTemplatesDir, {
          dryRun: opts.dryRun,
          force: opts.forceTemplates,
          cliVersion,
        });

  const skills =
    opts.refreshSkills === false
      ? undefined
      : await refreshSkills(opts.bundledSkillsDir, {
          dryRun: opts.dryRun,
          force: opts.forceSkills,
          cliVersion,
        });

  const shims = await detectShims();
  if (shims.conflicts.length > 1) {
    warnings.push(
      `detected ${shims.conflicts.length} diffwiki installations: ${shims.conflicts.map((s) => `${s.path} (${s.version ?? 'unknown'})`).join(', ')}`,
    );
  }

  return {
    mode: opts.mode,
    dryRun: opts.dryRun,
    cliVersion,
    home: opts.home,
    migrations,
    ui,
    templates,
    skills,
    shims,
    warnings,
  };
}

function buildInstallCommand(method: InstallMethod, target: string): string[] {
  const spec = `diffwiki@${target}`;
  if (method === 'pnpm-global') return ['pnpm', 'add', '-g', spec];
  if (method === 'bun-global') return ['bun', 'add', '-g', spec];
  return ['npm', 'install', '-g', spec];
}

function buildSkipInstallArgs(opts: UpdateOptions): string[] {
  const args = ['update', '--skip-install', '--json'];
  if (opts.restartUi === false) args.push('--no-ui-restart');
  if (opts.refreshTemplates === false) args.push('--no-templates');
  if (opts.refreshSkills === false) args.push('--no-skills');
  if (opts.forceTemplates) args.push('--force-templates');
  if (opts.forceSkills) args.push('--force-skills');
  return args;
}

async function resolveReExecBinary(): Promise<string | undefined> {
  const override = process.env.DIFFWIKI_UPDATE_NEXT_BIN;
  if (override) return override;
  const shims = await detectShims({ scanOnlyPath: true });
  return shims.activePath;
}

async function execReExecBinary(nextBin: string, args: string[]): Promise<UpdateReport> {
  const cmd = nextBin.endsWith('.js') || nextBin.endsWith('.mjs') ? process.execPath : nextBin;
  const argv = cmd === process.execPath ? [nextBin, ...args] : args;
  const { stdout } = await execFileAsync(cmd, argv, {
    env: process.env,
    timeout: 60_000,
    maxBuffer: 10 * 1024 * 1024,
  });
  return JSON.parse(stdout.trim()) as UpdateReport;
}

async function runExternal(cmd: string, args: string[]): Promise<void> {
  await execFileAsync(cmd, args, {
    env: process.env,
    timeout: 120_000,
    maxBuffer: 10 * 1024 * 1024,
  });
}

async function hasCommand(cmd: string): Promise<boolean> {
  const checker = process.platform === 'win32' ? 'where' : 'which';
  try {
    await execFileAsync(checker, [cmd], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

async function probeBinaryVersion(binPath: string, realPath: string): Promise<string | undefined> {
  // Fast path for Node packages: read ../package.json beside dist/bin.js (zero subprocess cost).
  for (const rel of ['../package.json', 'package.json']) {
    try {
      const pkgPath = path.resolve(path.dirname(realPath), rel);
      const parsed = JSON.parse(await fs.readFile(pkgPath, 'utf8')) as { name?: string; version?: string };
      if (parsed.name === 'diffwiki' && typeof parsed.version === 'string' && parsed.version.length > 0) {
        return parsed.version;
      }
    } catch {
      /* fall through */
    }
  }
  try {
    const { stdout } = await execFileAsync(binPath, ['--version'], {
      env: { ...process.env, DIFFWIKI_LOG: 'fatal' },
      timeout: 1500,
    });
    const trimmed = stdout.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  } catch {
    return undefined;
  }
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

async function isExecutable(filePath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) return false;
    await fs.access(filePath, fs.constants.X_OK);
    return true;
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

function splitCommand(raw: string): string[] {
  return raw.trim().split(/\s+/).filter(Boolean);
}
