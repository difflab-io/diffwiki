/**
 * `diffwiki update` orchestration.
 *
 * Delegates package-manager detection, global install, shim scanning, and
 * target-binary re-exec to `@diffwiki/tsinstall`, and delegates skill updates
 * to `npx skills update --global --source difflab-io/diffwiki --yes`.
 *
 * @module
 */

import {
  detectBinaryShims,
  detectInstallMethod as detectCliInstallMethod,
  installGlobalPackage,
  reExecJsonBinary,
  type InstallMethod,
  type ShimEntry,
  type ShimReport,
} from '@diffwiki/tsinstall';
import { createLibLogger } from '@diffwiki/tsutils/logx';
import { runCommand, splitCommand } from '@diffwiki/tsutils/server/processx';
import {
  detectHomeVersionStatus,
  inspectTemplateDrift,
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

export type { InstallMethod, ShimEntry, ShimReport };

export interface InstallStepReport {
  method: InstallMethod;
  command?: string[];
  executed: boolean;
  reshimmed?: boolean;
  reExecutedBin?: string;
  skippedReason?: string;
}

export interface SkillsUpdateReport {
  command: string[];
  executed: boolean;
  skippedReason?: string;
  error?: string;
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
  bundledTemplatesDir: string;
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
  skills?: SkillsUpdateReport;
  shims?: ShimReport;
  warnings: string[];
}

// api -------------------------------------------------------------------------

const DEFAULT_SKILLS_UPDATE_CMD = [
  'npx',
  '-y',
  'skills',
  'update',
  '--global',
  '--source',
  'difflab-io/diffwiki',
  '--yes',
];
const log = createLibLogger('diffwiki', 'update');

/** Detect how the currently running `diffwiki` CLI was installed. */
export function detectInstallMethod(execScriptPath = process.argv[1] ?? ''): InstallMethod {
  return detectCliInstallMethod(execScriptPath, '/apps/diffwiki/dist/bin.js');
}

/** Scan PATH and standard version managers for `diffwiki` executables and conflicts. */
export async function detectShims(opts?: { pathEnv?: string; scanOnlyPath?: boolean }): Promise<ShimReport> {
  const report = await detectBinaryShims('diffwiki', {
    pkgName: 'diffwiki',
    pathEnv: opts?.pathEnv,
    scanOnlyPath: opts?.scanOnlyPath ?? process.env.DIFFWIKI_SHIM_SCAN_ONLY_PATH === '1',
    extraEnv: { DIFFWIKI_LOG: 'fatal' },
  });
  log.debug('scanned shims', {
    activePath: report.activePath,
    count: report.installations.length,
    conflictCount: report.conflicts.length,
  });
  return report;
}

/** Update installed `dw-*` skills via `npx skills update` (respects `DIFFWIKI_SKILLS_UPDATE_CMD`). */
export async function updateInstalledSkills(dryRun = false): Promise<SkillsUpdateReport> {
  const custom = process.env.DIFFWIKI_SKILLS_UPDATE_CMD;
  const command = custom ? splitCommand(custom) : [...DEFAULT_SKILLS_UPDATE_CMD];
  if (dryRun) {
    return { command, executed: false, skippedReason: 'dry-run' };
  }
  log.debug('updating skills via npx skills', { command });
  try {
    await runCommand(command[0], command.slice(1), { timeoutMs: 60_000 });
    return { command, executed: true };
  } catch (err) {
    return {
      command,
      executed: false,
      error: `skills update failed (${(err as Error).message}) — run \`${DEFAULT_SKILLS_UPDATE_CMD.join(' ')}\` manually`,
    };
  }
}

/** Execute `diffwiki update` across `--check`, `--migrate-only`, `--skip-install`, and full self-update modes. */
export async function runUpdate(opts: UpdateOptions): Promise<UpdateReport> {
  const home = resolveHome();
  const dryRun = Boolean(opts.dryRun);

  if (opts.migrateOnly) {
    const migrations = await runMigrations({ home, dryRun, targetVersion: resolveTargetVersion(cliVersion) });
    return { mode: 'migrate-only', dryRun, cliVersion, home, migrations, warnings: [] };
  }

  if (opts.check) {
    const [homeStatus, uiInspection, templates, shims] = await Promise.all([
      detectHomeVersionStatus({ home, targetVersion: resolveTargetVersion(cliVersion) }),
      inspectUiServer(cliVersion, home),
      inspectTemplateDrift(opts.bundledTemplatesDir),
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
      skills: await updateInstalledSkills(true),
      shims,
      warnings: [],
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
  const installResult = await installGlobalPackage({
    pkgName: 'diffwiki',
    target: opts.targetVersion || 'latest',
    method: detectInstallMethod(),
    dryRun,
    customInstallCmd: process.env.DIFFWIKI_UPDATE_INSTALL_CMD,
    localInstallHint: 'mise run install:local',
  });

  if (!installResult.executed) {
    const localReport = await runPostInstallTasks({ ...opts, home, dryRun, mode: 'full' });
    return {
      ...localReport,
      install: toInstallReport(installResult),
      warnings: [...installResult.warnings, ...localReport.warnings],
    };
  }

  const nextBin = await resolveReExecBinary();
  if (!nextBin) {
    const fallback = await runPostInstallTasks({ ...opts, home, dryRun: false, mode: 'full' });
    return {
      ...fallback,
      install: toInstallReport(installResult),
      warnings: [
        ...installResult.warnings,
        'could not locate newly installed diffwiki binary; running post-install tasks in current process',
        ...fallback.warnings,
      ],
    };
  }

  const childArgs = buildSkipInstallArgs(opts);
  log.debug('re-executing newly installed binary', { nextBin, args: childArgs });
  const childReport = await reExecJsonBinary<UpdateReport>(nextBin, childArgs);
  return {
    ...childReport,
    mode: 'full',
    install: { ...toInstallReport(installResult), reExecutedBin: nextBin },
    warnings: [...installResult.warnings, ...(childReport.warnings ?? [])],
  };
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

  const skills = opts.refreshSkills === false ? undefined : await updateInstalledSkills(opts.dryRun);
  if (skills?.error) warnings.push(skills.error);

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

function toInstallReport(result: Awaited<ReturnType<typeof installGlobalPackage>>): InstallStepReport {
  return {
    method: result.method,
    command: result.command,
    executed: result.executed,
    reshimmed: result.reshimmed,
    skippedReason: result.skippedReason,
  };
}

function buildSkipInstallArgs(opts: UpdateOptions): string[] {
  const args = ['update', '--skip-install', '--json'];
  if (opts.restartUi === false) args.push('--no-ui-restart');
  if (opts.refreshTemplates === false) args.push('--no-templates');
  if (opts.refreshSkills === false) args.push('--no-skills');
  if (opts.forceTemplates) args.push('--force-templates');
  return args;
}

async function resolveReExecBinary(): Promise<string | undefined> {
  const override = process.env.DIFFWIKI_UPDATE_NEXT_BIN;
  if (override) return override;
  const shims = await detectShims({ scanOnlyPath: true });
  return shims.activePath;
}
