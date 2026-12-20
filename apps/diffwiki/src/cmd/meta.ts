import { readFile } from 'node:fs/promises';
import { Option, type Command } from 'commander';
import {
  createMetaRecord,
  DiffwikiError,
  findWiki,
  initMeta,
  listTemplates,
  listWikis,
  parseFrontmatter,
  reindexMeta,
  WikiNotFoundError,
  type MetaKind,
  type MetaResult,
} from 'diffwiki-core';
import { withErrors } from '../runtime';
import { bundledTemplatesDir } from './shared';

// api -------------------------------------------------------------------------

export function registerMetaCommands(program: Command): void {
  const meta = program.command('meta').description('Capture raw sources beside wiki and article paths');

  meta
    .command('init')
    .description('Create missing source manifests for existing articles')
    .argument('[wiki]', 'limit to one remembered wiki')
    .option('--json', 'output paths and diagnostics as JSON')
    .action(withErrors(metaInitAction));

  meta
    .command('new')
    .description('Create a source-record template for a wiki or exact article filename')
    .argument('<target>', 'wiki or wiki:relative-file.md')
    .addOption(
      new Option('--template <kind>', 'source template')
        .choices(['history', 'external-source-extract', 'dream-learning'])
        .makeOptionMandatory(),
    )
    .option('--json', 'output the record and index paths as JSON')
    .action(withErrors(metaNewAction));

  meta
    .command('reindex')
    .description('Refresh generated source listings from current metadata files')
    .argument('[wiki]', 'limit to one wiki')
    .option('--json', 'output paths and diagnostics as JSON')
    .action(
      withErrors(async (slug: string | undefined, opts: { json?: boolean }) =>
        reportMeta(await reindexMeta(slug), opts),
      ),
    );
}

// helpers ---------------------------------------------------------------------

function reportMeta(result: MetaResult, opts: { json?: boolean }): void {
  if (opts.json) console.log(JSON.stringify(result, null, 2));
  else {
    console.log(`Metadata: ${result.created.length} mirrors created, ${result.kept.length} kept.`);
    for (const file of result.index_paths) console.log(file);
  }
  for (const warning of result.warnings) console.error(`! ${warning}`);
  for (const error of result.errors) console.error(`✖ ${error}`);
  if (result.errors.length) process.exitCode = 1;
}

async function metaInitAction(slug: string | undefined, opts: { json?: boolean }): Promise<void> {
  const entries = slug ? [await findWiki(slug)] : await listWikis();
  if (entries.some((entry) => !entry)) throw new WikiNotFoundError(slug!);
  reportMeta(await initMeta(entries.filter((entry) => entry !== undefined)), opts);
}

async function metaNewAction(target: string, opts: { template: MetaKind; json?: boolean }): Promise<void> {
  const colon = target.indexOf(':');
  const slug = colon < 0 ? target : target.slice(0, colon);
  const articlePath = colon < 0 ? undefined : target.slice(colon + 1);
  const entry = await findWiki(slug);
  if (!entry) throw new WikiNotFoundError(slug);
  const template = (await listTemplates(bundledTemplatesDir(), 'meta')).find((item) => item.shape === opts.template);
  if (!template) throw new DiffwikiError(`Metadata template ${opts.template} not found. Run: diffwiki templates init`);
  try {
    const { body } = parseFrontmatter(await readFile(template.path, 'utf8'));
    const record = await createMetaRecord(entry, articlePath, opts.template, body.replace(/<!--[\s\S]*?-->/g, ''));
    console.log(opts.json ? JSON.stringify(record, null, 2) : record.path);
  } catch (err) {
    if (err instanceof DiffwikiError) throw err;
    throw new DiffwikiError(`Cannot capture ${target}: ${String(err)}`);
  }
}
