import type { Command } from 'commander';
import { resolveTargetVersion, runMigrations } from 'diffwiki-core';
import { withErrors } from '../runtime';
import { version } from '../version';

// types -----------------------------------------------------------------------

interface MigrateCliOpts {
  target?: string;
  dryRun?: boolean;
  json?: boolean;
}

// api -------------------------------------------------------------------------

export function registerMigrateCommands(program: Command): void {
  program
    .command('migrate')
    .description('Run pending one-way home migration scripts for the current CLI version')
    .option('--target <dir>', 'optional target path override forwarded to migration scripts')
    .option('--dry-run', 'preview pending migration scripts without modifying disk')
    .option('--json', 'output migration report as JSON')
    .action(withErrors((opts: MigrateCliOpts) => migrateAction(opts), { guardHome: false }));
}

// helpers ---------------------------------------------------------------------

async function migrateAction(opts: MigrateCliOpts): Promise<void> {
  const result = await runMigrations({
    dryRun: opts.dryRun,
    targetVersion: resolveTargetVersion(version),
    options: opts.target ? { target: opts.target } : undefined,
  });
  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (result.status === 'up-to-date') {
    console.log(`Home is up to date (${result.toVersion}).`);
    return;
  }
  const verb = result.dryRun ? 'Planned' : 'Applied';
  console.log(`${verb} ${result.steps.length} migration(s) (${result.fromVersion ?? 'fresh'} → ${result.toVersion}):`);
  for (const step of result.steps) {
    console.log(`  ✓ ${step.id} (${step.fromVersion} → ${step.toVersion})`);
  }
}
