import type { Command } from 'commander';
import { lintWikis } from 'diffwiki-core';
import { withErrors } from '../runtime';

// api -------------------------------------------------------------------------

export function registerLintCommands(program: Command): void {
  program
    .command('lint')
    .description('Lint articles against the template shapes (frontmatter, budgets, references)')
    .option('-w, --wikis <scope>', 'current | all | comma-separated slugs', 'current')
    .option('--prefix <folder>', 'optional folder path prefix within the selected wiki(s)')
    .action(withErrors((opts: { wikis: string; prefix?: string }) => lintAction(opts)));
}

// helpers ---------------------------------------------------------------------

async function lintAction(opts: { wikis: string; prefix?: string }): Promise<void> {
  const result = await lintWikis(opts.wikis, opts.prefix);
  for (const file of result.files) {
    if (file.findings.length === 0) {
      console.log(`✓ ${file.path}`);
      continue;
    }
    for (const f of file.findings) {
      console.log(`${f.level === 'error' ? '✖' : '!'} ${file.path}: ${f.message}`);
    }
  }
  console.log(`\n${result.fileCount} file(s), ${result.errorCount} error(s), ${result.warnCount} warning(s)`);
  if (result.errorCount > 0) process.exitCode = 1;
}
