import { Option, type Command } from 'commander';
import { listTemplates, refreshTemplates, seedTemplates, type TemplateCategory } from 'diffwiki-core';
import { withErrors } from '../runtime';
import { version } from '../version';
import { bundledTemplatesDir } from './shared';

// api -------------------------------------------------------------------------

export function registerTemplatesCommands(program: Command): void {
  const templates = program.command('templates').description('Manage authoring templates (~/.diffwiki/templates)');

  templates
    .command('init')
    .description('Seed ~/.diffwiki/templates from the bundled templates (never overwrites your own)')
    .action(withErrors(templatesInitAction));

  templates
    .command('refresh')
    .description('Refresh unmodified bundled templates while preserving user customizations')
    .option('--dry-run', 'preview template changes without writing')
    .option('-f, --force', 'overwrite user-customized templates with bundled defaults')
    .option('--json', 'output refresh result as JSON')
    .action(withErrors((opts: { dryRun?: boolean; force?: boolean; json?: boolean }) => templatesRefreshAction(opts)));

  templates
    .command('list')
    .description('List templates with their shape + purpose (read from each template frontmatter)')
    .addOption(
      new Option('--category <category>', 'template category').choices(['article', 'meta', 'all']).default('article'),
    )
    .option('--json', 'output as JSON')
    .action(withErrors((opts: { json?: boolean; category?: TemplateCategory | 'all' }) => templatesListAction(opts)));
}

// helpers ---------------------------------------------------------------------

async function templatesInitAction(): Promise<void> {
  const { seeded, skipped, dir } = await seedTemplates(bundledTemplatesDir(), { cliVersion: version });
  console.log(`Templates → ${dir}`);
  if (seeded.length > 0) console.log(`  seeded: ${seeded.join(', ')}`);
  if (skipped.length > 0) console.log(`  kept existing (user overrides): ${skipped.join(', ')}`);
  if (seeded.length === 0 && skipped.length === 0) console.log('  (no bundled templates found)');
}

async function templatesRefreshAction(opts: { dryRun?: boolean; force?: boolean; json?: boolean }): Promise<void> {
  const result = await refreshTemplates(bundledTemplatesDir(), {
    dryRun: opts.dryRun,
    force: opts.force,
    cliVersion: version,
  });
  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  const prefix = opts.dryRun ? '[dry-run] ' : '';
  console.log(`${prefix}Templates → ${result.dirs[0]}`);
  if (result.seeded.length > 0) console.log(`  seeded: ${result.seeded.join(', ')}`);
  if (result.updated.length > 0) console.log(`  updated: ${result.updated.join(', ')}`);
  if (result.keptCustom.length > 0) console.log(`  kept custom: ${result.keptCustom.join(', ')}`);
  if (result.seeded.length === 0 && result.updated.length === 0) console.log('  all bundled templates up to date');
}

async function templatesListAction(opts: { json?: boolean; category?: TemplateCategory | 'all' }): Promise<void> {
  const infos = await listTemplates(bundledTemplatesDir(), opts.category);
  if (infos.length === 0) {
    console.log('No templates found.');
    return;
  }
  if (opts.json) {
    console.log(JSON.stringify(infos, null, 2));
    return;
  }
  for (const t of infos) {
    const budget = t.budget ? `  [${t.budget[0]}–${t.budget[1]} tok]` : '';
    console.log(`${t.shape}\t${t.purpose}${budget}`);
  }
}
