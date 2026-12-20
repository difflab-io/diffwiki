import type { Command } from 'commander';
import { readContext, setContextWikis } from 'diffwiki-core';
import { withErrors } from '../runtime';
import { parseNames, warnUnknownWikis } from './shared';

// api -------------------------------------------------------------------------

export function registerContextCommands(program: Command): void {
  const context = program
    .command('context')
    .description('Manage recall/search context (diffwiki.yaml -> context.wikis)');

  context
    .command('show')
    .description('Print the current recall-context wikis and optional paths')
    .action(withErrors(contextShowAction));

  context
    .command('set')
    .description('Replace the recall-context wikis')
    .argument('<slugs>', 'comma-separated wiki slugs')
    .option('--paths <prefixes>', 'optional comma-separated folder path prefixes')
    .action(withErrors((slugs: string, opts: { paths?: string }) => contextSetAction(slugs, opts)));

  context
    .command('add')
    .description('Add wikis to the recall context')
    .argument('<slugs>', 'comma-separated wiki slugs')
    .action(withErrors((slugs: string) => contextAddAction(slugs)));

  context
    .command('remove')
    .description('Remove wikis from the recall context')
    .argument('<slugs>', 'comma-separated wiki slugs')
    .action(withErrors((slugs: string) => contextRemoveAction(slugs)));
}

// helpers ---------------------------------------------------------------------

function reportContext(wikis: string[], file: string, paths?: string[]): void {
  const pathPart = paths && paths.length > 0 ? ` (paths: [${paths.join(', ')}])` : '';
  console.log(`context.wikis = [${wikis.join(', ')}]${pathPart} -> ${file}`);
}

async function contextShowAction(): Promise<void> {
  const ctx = await readContext(process.cwd());
  if (!ctx || ctx.wikis.length === 0) {
    console.log('No recall context set. Set one: diffwiki context set <a,b,c>');
    return;
  }
  for (const w of ctx.wikis) console.log(w);
  if (ctx.paths && ctx.paths.length > 0) {
    console.log(`paths: ${ctx.paths.join(', ')}`);
  }
}

async function contextSetAction(slugs: string, opts: { paths?: string }): Promise<void> {
  const list = parseNames(slugs);
  const paths = opts.paths !== undefined ? parseNames(opts.paths) : undefined;
  const file = await setContextWikis(process.cwd(), list, paths);
  await warnUnknownWikis(list);
  reportContext(list, file, paths);
}

async function contextAddAction(slugs: string): Promise<void> {
  const cur = await readContext(process.cwd());
  const merged = [...(cur?.wikis ?? [])];
  for (const s of parseNames(slugs)) if (!merged.includes(s)) merged.push(s);
  const file = await setContextWikis(process.cwd(), merged, cur?.paths);
  await warnUnknownWikis(merged);
  reportContext(merged, file, cur?.paths);
}

async function contextRemoveAction(slugs: string): Promise<void> {
  const cur = await readContext(process.cwd());
  const drop = new Set(parseNames(slugs));
  const kept = (cur?.wikis ?? []).filter((w) => !drop.has(w));
  const file = await setContextWikis(process.cwd(), kept, cur?.paths);
  reportContext(kept, file, cur?.paths);
}
