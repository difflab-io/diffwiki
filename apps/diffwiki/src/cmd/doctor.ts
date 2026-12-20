import type { Command } from 'commander';
import {
  detectHomeVersionStatus,
  doctor,
  refreshTemplates,
  resolveTargetVersion,
  type Diagnostic,
} from 'diffwiki-core';
import { checkSearchHealth } from 'diffwiki-search';
import { withErrors } from '../runtime';
import { inspectUiServer, reconcileUiServer } from '../ui-server';
import { detectShims, updateInstalledSkills } from '../update';
import { version } from '../version';
import { bundledTemplatesDir, icon } from './shared';

// api -------------------------------------------------------------------------

export function registerDoctorCommands(program: Command): void {
  program
    .command('doctor')
    .description('Diagnose configuration, home version, search engines, UI server, shims, templates, and skills')
    .option('--fix', 'restart stale UI servers and refresh unmodified templates and skills')
    .option('--json', 'output diagnostics as JSON')
    .action(withErrors((opts: { fix?: boolean; json?: boolean }) => doctorAction(opts), { guardHome: false }));
}

// helpers ---------------------------------------------------------------------

async function doctorAction(opts: { fix?: boolean; json?: boolean }): Promise<void> {
  if (opts.fix) {
    await applyDoctorFixes(Boolean(opts.json));
  }

  const { uiInspection, shims, extraDiagnostics } = await collectRuntimeDiagnostics();
  const diagnostics = await doctor({
    bundledTemplatesDir: bundledTemplatesDir(),
    cliVersion: version,
    extraDiagnostics,
  });

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          ok: !diagnostics.some((d) => d.level === 'error'),
          cliVersion: version,
          diagnostics,
          ui: uiInspection,
          shims,
        },
        null,
        2,
      ),
    );
  } else {
    for (const d of diagnostics) {
      console.log(`${icon(d.level)} ${d.message}`);
    }
  }
  if (diagnostics.some((d) => d.level === 'error')) {
    process.exitCode = 1;
  }
}

async function applyDoctorFixes(quiet: boolean): Promise<void> {
  const versionStatus = await detectHomeVersionStatus({ targetVersion: resolveTargetVersion(version) });
  if (versionStatus.state !== 'current' && versionStatus.state !== 'fresh') {
    if (!quiet) {
      const cmd = versionStatus.state === 'migration-required' ? 'diffwiki migrate' : 'diffwiki update';
      console.log(`! Skipping --fix mutations while home is ${versionStatus.state}; run \`${cmd}\` first.\n`);
    }
    return;
  }

  if (!quiet) console.log('Repairing UI server and bundled assets…');
  const uiFix = await reconcileUiServer({ restart: true });
  if (!quiet) printUiFixResult(uiFix);
  await refreshTemplates(bundledTemplatesDir(), { cliVersion: version });
  const skillsFix = await updateInstalledSkills();
  if (!quiet && skillsFix.error) {
    console.log(`! skills · ${skillsFix.error}`);
  }
  if (!quiet) console.log('');
}

function printUiFixResult(uiFix: Awaited<ReturnType<typeof reconcileUiServer>>): void {
  if (uiFix.action === 'restarted' || uiFix.action === 'cleared-dead') {
    console.log(`✓ ui · ${uiFix.action}`);
  } else if (uiFix.error) {
    console.log(`✖ ui · ${uiFix.error}`);
  }
}

async function collectRuntimeDiagnostics(): Promise<{
  uiInspection: Awaited<ReturnType<typeof inspectUiServer>>;
  shims: Awaited<ReturnType<typeof detectShims>>;
  extraDiagnostics: Diagnostic[];
}> {
  const extraDiagnostics: Diagnostic[] = [...(await checkSearchHealth())];
  const uiInspection = await inspectUiServer();
  if (uiInspection.status === 'current' && uiInspection.state) {
    extraDiagnostics.push({
      level: 'ok',
      message: `UI server running at ${uiInspection.state.url} (pid ${uiInspection.state.pid}, v${uiInspection.health?.version ?? uiInspection.state.version ?? version})`,
    });
  } else if (uiInspection.status !== 'stopped') {
    extraDiagnostics.push({
      level: 'warn',
      message: `UI server ${uiInspection.status}: ${uiInspection.reasons.join('; ')} — run: diffwiki update --skip-install`,
    });
  }

  const shims = await detectShims();
  if (shims.conflicts.length > 1) {
    extraDiagnostics.push({
      level: 'warn',
      message: `multiple diffwiki binaries detected: ${shims.conflicts.map((s) => `${s.path} (${s.version ?? 'unknown'})`).join(', ')}`,
    });
  } else if (shims.activePath) {
    extraDiagnostics.push({
      level: 'ok',
      message: `CLI binary: ${shims.activePath} (${shims.installations[0]?.version ?? version})`,
    });
  }

  return { uiInspection, shims, extraDiagnostics };
}
