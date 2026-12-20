import type { Command } from 'commander';
import { withErrors } from '../runtime';
import { runUpdate, type UpdateReport } from '../update';
import { bundledTemplatesDir } from './shared';

// types -----------------------------------------------------------------------

interface UpdateCliOpts {
  check?: boolean;
  skipInstall?: boolean;
  migrateOnly?: boolean;
  version?: string;
  dryRun?: boolean;
  uiRestart: boolean;
  templates: boolean;
  skills: boolean;
  forceTemplates?: boolean;
  json?: boolean;
}

// api -------------------------------------------------------------------------

export function registerUpdateCommands(program: Command): void {
  program
    .command('update')
    .description(
      'Upgrade the diffwiki CLI, run pending migrations, restart stale UI servers, and refresh templates/skills',
    )
    .option(
      '--check',
      'inspect version, migrations, UI server, shims, templates, and skills without modifying anything',
    )
    .option('--skip-install', 'skip package installation and run only post-upgrade tasks')
    .option('--migrate-only', 'run only pending home migration scripts')
    .option('--version <ver>', 'target package version or dist-tag (default: latest)', 'latest')
    .option('--dry-run', 'preview update actions without modifying files or processes')
    .option('--no-ui-restart', 'stop stale UI servers without restarting them')
    .option('--no-templates', 'skip refreshing bundled authoring templates')
    .option('--no-skills', 'skip updating installed dw-* skills via npx skills')
    .option('--force-templates', 'overwrite user-customized templates with bundled defaults')
    .option('--json', 'output update report as JSON')
    .action(withErrors((opts: UpdateCliOpts) => updateAction(opts), { guardHome: false }));
}

// helpers ---------------------------------------------------------------------

async function updateAction(opts: UpdateCliOpts): Promise<void> {
  const report = await runUpdate({
    check: opts.check,
    skipInstall: opts.skipInstall,
    migrateOnly: opts.migrateOnly,
    targetVersion: opts.version,
    dryRun: opts.dryRun,
    restartUi: opts.uiRestart,
    refreshTemplates: opts.templates,
    refreshSkills: opts.skills,
    forceTemplates: opts.forceTemplates,
    bundledTemplatesDir: bundledTemplatesDir(),
  });
  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    printUpdateReport(report);
  }
  if (report.ui && 'error' in report.ui && report.ui.error) {
    process.exitCode = 1;
  }
}

function printUpdateReport(report: UpdateReport): void {
  console.log(`diffwiki update [${report.mode}] (v${report.cliVersion}) — home: ${report.home}`);
  if (report.install) {
    if (report.install.executed) {
      console.log(`  ✓ installed via ${report.install.method}${report.install.reshimmed ? ' + mise reshim' : ''}`);
    } else if (report.install.skippedReason) {
      console.log(`  ! install skipped (${report.install.skippedReason})`);
    }
  }
  if (report.migrations) {
    console.log(
      `  ✓ migrations: ${report.migrations.status} (${report.migrations.steps.length} step(s), ${report.migrations.fromVersion ?? 'fresh'} → ${report.migrations.toVersion})`,
    );
  }
  if (report.ui) {
    const action = 'action' in report.ui ? report.ui.action : report.ui.inspection.status;
    console.log(`  ✓ UI server: ${action}`);
  }
  if (report.templates) {
    console.log(
      `  ✓ templates: ${report.templates.seeded.length} seeded, ${report.templates.updated.length} updated, ${report.templates.keptCustom.length} custom kept`,
    );
  }
  if (report.skills) {
    if (report.skills.executed) {
      console.log(`  ✓ skills: updated via ${report.skills.command.join(' ')}`);
    } else if (report.skills.skippedReason) {
      console.log(`  ! skills: skipped (${report.skills.skippedReason})`);
    }
  }
  for (const warning of report.warnings) {
    console.error(`! ${warning}`);
  }
}
