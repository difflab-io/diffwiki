import { readFile } from 'node:fs/promises';
import type { Command } from 'commander';
import {
  createMetaRecord,
  deprecateMetaRecord,
  DiffwikiError,
  findWiki,
  initMeta,
  InvalidTargetError,
  listTemplates,
  listWikis,
  parseFrontmatter,
  reindexMeta,
  WikiNotFoundError,
  type MetaResult,
} from 'diffwiki-core';
import { withErrors } from '../runtime';
import { bundledTemplatesDir } from './shared';

// api -------------------------------------------------------------------------

export function registerMetaCommands(program: Command): void {
  const meta = program
    .command('meta')
    .description('Capture colocated source metadata under .meta/ beside wikis and articles');

  meta
    .command('init')
    .description('Create missing colocated .meta/META.md manifests for existing articles')
    .argument('[wiki]', 'limit to one remembered wiki')
    .option('--json', 'output paths and diagnostics as JSON')
    .action(withErrors(metaInitAction));

  meta
    .command('new')
    .description('Create a YYYYMMDD-<slug>.md metadata record under <target>/.meta/records/')
    .argument('<target>', 'wiki or wiki:<slug> or wiki:<slug>/index.md')
    .requiredOption('--template <shape>', 'category: meta template shape (bundled or user-defined)')
    .option('--title <text>', 'human title slugified into YYYYMMDD-<slug>.md (defaults to template shape)')
    .option('--json', 'output the record and index paths as JSON')
    .action(withErrors(metaNewAction));

  meta
    .command('deprecate')
    .description('Mark an existing metadata record status: deprecated without modifying its body')
    .argument('<target>', 'wiki:<relative-path-to-.meta/records/file.md>')
    .option('--superseded-by <path>', 'relative path to the newer superseding record')
    .option('--reason <text>', 'short Simple English explanation for deprecating this record')
    .option('--json', 'output the updated record and index paths as JSON')
    .action(withErrors(metaDeprecateAction));

  meta
    .command('reindex')
    .description('Refresh generated colocated .meta/META.md listings from current metadata records')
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
    console.log(`Metadata: ${result.created.length} manifests created, ${result.kept.length} kept.`);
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

async function metaNewAction(
  target: string,
  opts: { template: string; title?: string; json?: boolean },
): Promise<void> {
  const colon = target.indexOf(':');
  const slug = colon < 0 ? target : target.slice(0, colon);
  const articleTarget = colon < 0 ? undefined : target.slice(colon + 1);
  const entry = await findWiki(slug);
  if (!entry) throw new WikiNotFoundError(slug);
  const metaTemplates = await listTemplates(bundledTemplatesDir(), 'meta');
  const template = metaTemplates.find((item) => item.shape === opts.template);
  if (!template) {
    const known = metaTemplates.map((item) => item.shape).join(', ');
    throw new DiffwikiError(`Metadata template "${opts.template}" not found (available: ${known || 'none'}).`);
  }
  try {
    const { body } = parseFrontmatter(await readFile(template.path, 'utf8'));
    const record = await createMetaRecord(
      entry,
      articleTarget,
      opts.template,
      body.replace(/<!--[\s\S]*?-->/g, '').replace(/^\n+/, '\n'),
      { title: opts.title, allowCustomKind: true },
    );
    console.log(opts.json ? JSON.stringify(record, null, 2) : record.path);
  } catch (err) {
    if (err instanceof DiffwikiError) throw err;
    throw new DiffwikiError(`Cannot capture ${target}: ${String(err)}`);
  }
}

async function metaDeprecateAction(
  target: string,
  opts: { supersededBy?: string; reason?: string; json?: boolean },
): Promise<void> {
  const colon = target.indexOf(':');
  if (colon <= 0 || colon === target.length - 1) {
    throw new InvalidTargetError(target, 'expected "wiki:<relative-path-to-.meta/records/file.md>"');
  }
  const slug = target.slice(0, colon);
  const recordRelPath = target.slice(colon + 1);
  const entry = await findWiki(slug);
  if (!entry) throw new WikiNotFoundError(slug);
  const record = await deprecateMetaRecord(entry, recordRelPath, {
    supersededBy: opts.supersededBy,
    reason: opts.reason,
  });
  console.log(opts.json ? JSON.stringify(record, null, 2) : record.path);
}
