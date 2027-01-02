import type { Command } from 'commander';
import {
  addWiki,
  initWiki,
  InvalidTargetError,
  listDrafts,
  listWikis,
  refreshWiki,
  removeWiki,
  resolveDefaultWiki,
  updateWikiTitle,
  wikiGitStatus,
} from 'diffwiki-core';
import { withErrors } from '../runtime';
import { editAction } from './shared';

// types -----------------------------------------------------------------------

interface AddWikiCliOpts {
  path?: string;
  name?: string;
  hidden?: boolean;
  json?: boolean;
}

interface InitWikiCliOpts {
  path?: string;
  name?: string;
  title?: string;
  json?: boolean;
}

interface RemoveWikiCliOpts {
  deleteClone?: boolean;
  force?: boolean;
  json?: boolean;
}

interface RenameWikiCliOpts {
  title?: string;
  syncConfig?: boolean;
  json?: boolean;
}

// api -------------------------------------------------------------------------

export function registerWikiCommands(program: Command): void {
  program
    .command('list')
    .description('List all remembered wikis')
    .option('--json', 'output remembered wikis as JSON')
    .action(withErrors((opts: { json?: boolean }) => listWikisAction(opts)));

  program
    .command('add')
    .description('Add a wiki from a local Git directory or remote Git URL')
    .argument('<target>', 'local directory path or Git URL (<url> or <owner>/<repo>)')
    .option('-p, --path <subdir>', 'subdirectory inside the Git repository')
    .option('-n, --name <slug>', 'explicit URL-safe wiki slug (no "." characters)')
    .option('--hidden', 'register as a hidden system wiki (audience: system)')
    .option('--json', 'output added wiki entry as JSON')
    .action(withErrors((target: string, opts: AddWikiCliOpts) => addWikiAction(target, opts)));

  program
    .command('init')
    .description('Initialize a single-path diffwiki.yaml in the current Git repository and register it')
    .option('-p, --path <dir>', 'wiki content directory relative to repo root', 'wiki')
    .option('-n, --name <slug>', 'explicit URL-safe wiki slug (default: repo name)')
    .option('--title <title>', 'optional display title written to diffwiki.yaml')
    .option('--json', 'output initialized wiki entry as JSON')
    .action(withErrors((opts: InitWikiCliOpts) => initWikiAction(opts)));

  program
    .command('remove')
    .description('Unregister a wiki (leaves disk files untouched unless --delete-clone is passed)')
    .argument('<slug>', 'wiki slug')
    .option('--delete-clone', 'delete the managed clone directory wikis/<slug>/repo (keeps meta/)')
    .option('-f, --force', 'allow --delete-clone even when the managed clone has dirty or unpushed changes')
    .option('--json', 'output removed wiki entry as JSON')
    .action(withErrors((slug: string, opts: RemoveWikiCliOpts) => removeWikiAction(slug, opts)));

  program
    .command('refresh')
    .description('Pull remote updates and refresh cached push permissions for one or all wikis')
    .argument('[slug]', 'wiki slug (default: all remembered wikis)')
    .option('--json', 'output refreshed wiki entries as JSON')
    .action(withErrors((slug: string | undefined, opts: { json?: boolean }) => refreshWikiAction(slug, opts)));

  program
    .command('rename')
    .description("Change a remembered wiki's display name without changing its slug or clone path")
    .argument('<slug>', 'wiki slug')
    .argument('[title]', 'new display name (alternative to --title)')
    .option('--title <name>', 'new display name')
    .option('--sync-config', 'also update title in diffwiki.yaml (writable wikis only)')
    .option('--json', 'output updated wiki entry as JSON')
    .action(
      withErrors((slug: string, titleArg: string | undefined, opts: RenameWikiCliOpts) =>
        renameWikiAction(slug, titleArg, opts),
      ),
    );

  program
    .command('edit')
    .description('Open a wiki or article in your editor (read-only wikis are rejected)')
    .argument('[target]', 'wiki slug or "wiki:slug" (default: cwd wiki or defaultWiki)')
    .option('--editor <cmd>', 'editor command (overrides config `editor`, $VISUAL, $EDITOR)')
    .action(withErrors((target: string | undefined, opts: { editor?: string }) => editWikiAction(target, opts.editor)));
}

// helpers ---------------------------------------------------------------------

async function editWikiAction(target: string | undefined, editorFlag?: string): Promise<void> {
  try {
    const wikiSlug = target?.includes(':') ? target.split(':')[0] : target;
    const entry = await resolveDefaultWiki(wikiSlug || undefined);
    const drafts = await listDrafts(entry.slug).catch(() => undefined);
    if (drafts && drafts.overlaps.length > 0) {
      for (const o of drafts.overlaps) {
        console.error(
          `! overlap warning: "${o.slug}" is also modified on ${o.branches.join(', ')} (use \`diffwiki draft edit\` to edit a learning PR directly)`,
        );
      }
    }
  } catch {
    /* let editAction report target resolution errors */
  }
  await editAction(target, editorFlag);
}

async function listWikisAction(opts: { json?: boolean }): Promise<void> {
  const wikis = await listWikis();
  if (opts.json) {
    console.log(JSON.stringify(wikis, null, 2));
    return;
  }
  if (wikis.length === 0) {
    console.log('No wikis yet. Add one with: diffwiki add <url-or-path> or diffwiki init');
    return;
  }
  for (const w of wikis) {
    const status = await wikiGitStatus(w);
    const branch = status?.branch ? `\t(${status.branch})` : '';
    const access = w.writable ? 'writable' : 'read-only';
    const display = w.title && w.title !== w.slug ? ` (${w.title})` : '';
    console.log(`${w.slug}${display}\t[${w.source.kind}:${access}]\t${w.path}${branch}`);
  }
}

async function addWikiAction(target: string, opts: AddWikiCliOpts): Promise<void> {
  const entry = await addWiki({
    target,
    subPath: opts.path,
    slug: opts.name,
    audience: opts.hidden ? 'system' : undefined,
  });
  if (opts.json) {
    console.log(JSON.stringify(entry, null, 2));
    return;
  }
  const status = await wikiGitStatus(entry);
  const branch = status?.branch ? ` (${status.branch})` : '';
  const access = entry.writable ? 'writable' : 'read-only';
  console.log(`Added wiki "${entry.slug}" [${entry.source.kind}, ${access}]${branch} -> ${entry.path}`);
}

async function initWikiAction(opts: InitWikiCliOpts): Promise<void> {
  const entry = await initWiki({
    cwd: process.cwd(),
    wikiPath: opts.path,
    slug: opts.name,
    title: opts.title,
  });
  if (opts.json) {
    console.log(JSON.stringify(entry, null, 2));
    return;
  }
  console.log(`Initialized wiki "${entry.slug}" at ${entry.path}`);
}

async function removeWikiAction(slug: string, opts: RemoveWikiCliOpts): Promise<void> {
  const entry = await removeWiki(slug, {
    deleteClone: opts.deleteClone,
    force: opts.force,
  });
  if (opts.json) {
    console.log(JSON.stringify(entry, null, 2));
    return;
  }
  if (opts.deleteClone && entry.managed && entry.slug !== 'personal') {
    console.log(`Removed wiki "${entry.slug}" and deleted managed clone (meta/ kept).`);
  } else {
    console.log(`Unregistered wiki "${entry.slug}" (files kept at ${entry.path})`);
  }
}

async function refreshWikiAction(slug: string | undefined, opts: { json?: boolean }): Promise<void> {
  const refreshed = await refreshWiki(slug);
  if (opts.json) {
    console.log(JSON.stringify(refreshed, null, 2));
    return;
  }
  if (refreshed.length === 0) {
    console.log('No wikis registered.');
    return;
  }
  for (const w of refreshed) {
    console.log(`Refreshed "${w.slug}" [${w.writable ? 'writable' : 'read-only'}] -> ${w.path}`);
  }
}

async function renameWikiAction(slug: string, titleArg: string | undefined, opts: RenameWikiCliOpts): Promise<void> {
  const rawTitle = opts.title ?? titleArg ?? '';
  if (!rawTitle.trim()) {
    throw new InvalidTargetError(slug, 'provide a display title via --title <name> or positional <title>');
  }
  const updated = await updateWikiTitle(slug, rawTitle, { syncConfig: opts.syncConfig });
  if (opts.json) {
    console.log(JSON.stringify(updated, null, 2));
    return;
  }
  const synced = opts.syncConfig ? ' (synced diffwiki.yaml)' : '';
  console.log(`Renamed wiki "${updated.slug}" display title to "${updated.title}"${synced}`);
}
