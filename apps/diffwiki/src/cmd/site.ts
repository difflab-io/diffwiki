import type { Command } from 'commander';
import { runExport } from '../exporter';
import { runPreview } from '../preview';
import { withErrors } from '../runtime';

// types -----------------------------------------------------------------------

interface ExportCliOpts {
  out: string;
  base: string;
  wiki?: string;
  all?: boolean;
  filter?: string;
  exclude?: string;
  project?: string | boolean;
}

// api -------------------------------------------------------------------------

export function registerSiteCommands(program: Command): void {
  const site = program.command('site').description('Build and preview the published site');

  site
    .command('export')
    .description('Generate a static site (exports only the default wiki unless -w, --all, or --project is passed)')
    .requiredOption('-o, --out <dir>', 'output directory')
    .option('-b, --base <path>', 'base URL path (e.g. /my-repo/ for GitHub Pages)', '/')
    .option('-w, --wiki <slugs>', 'export explicit wiki slug(s) (comma-separated)')
    .option('--all', 'export all remembered wikis')
    .option('-f, --filter <globs>', 'only export wikis matching these globs (comma-separated)')
    .option('-e, --exclude <globs>', 'exclude wikis matching these globs (comma-separated)')
    .option('--project [dir]', 'build only the repo project from its diffwiki.yaml (default: cwd)')
    .action(withErrors((opts: ExportCliOpts) => exportAction(opts)));

  site
    .command('preview')
    .description('Preview the site from the repo diffwiki.yaml (or docs/)')
    .option('-p, --port <port>', 'port to serve on', '4321')
    .action(withErrors((opts: { port: string }) => previewAction(opts)));
}

// helpers ---------------------------------------------------------------------

async function exportAction(opts: ExportCliOpts): Promise<void> {
  await runExport({
    out: opts.out,
    base: opts.base,
    wiki: opts.wiki,
    all: opts.all,
    filter: opts.filter,
    exclude: opts.exclude,
    project: opts.project,
  });
}

async function previewAction(opts: { port: string }): Promise<void> {
  await runPreview({ cwd: process.cwd(), port: Number(opts.port) });
}
