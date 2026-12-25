import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Option, type Command } from 'commander';
import {
  discardDraftArticle,
  ensureManagedWorktree,
  InvalidTargetError,
  listDrafts,
  parseAddTarget,
  publishPage,
  resolveDefaultWiki,
  resolveDraftRef,
  resolveEditorCommand,
  writeDraftArticle,
  type Audience,
  type DraftSelector,
  type PublishStatus,
} from 'diffwiki-core';
import { collect, splitTags, withErrors } from '../runtime';

// types -----------------------------------------------------------------------

interface SelectorCliOpts {
  personal?: boolean;
  learning?: string;
  pr?: string;
  branch?: string;
}

interface DraftListCliOpts {
  scope?: 'all' | 'personal' | 'learning';
  topic?: string;
  fetch?: boolean;
  json?: boolean;
}

interface DraftWriteCliOpts extends SelectorCliOpts {
  title?: string;
  body?: string;
  tag: string[];
  audience?: Audience;
  status?: PublishStatus;
  message?: string;
  source?: 'local' | 'remote';
  session?: string;
  commit?: boolean;
  push?: boolean;
  json?: boolean;
}

interface DraftEditCliOpts extends SelectorCliOpts {
  editor?: string;
}

interface DraftDiscardCliOpts extends SelectorCliOpts {
  message?: string;
  json?: boolean;
}

interface DraftPublishCliOpts extends SelectorCliOpts {
  message?: string;
  json?: boolean;
}

// api -------------------------------------------------------------------------

export function registerDraftCommands(program: Command): void {
  const draft = program
    .command('draft')
    .description('Manage unpublished drafts on user/<username> (--personal) or shared learning/<topic> PRs');

  draft
    .command('list')
    .description('List personal drafts, open learning/<topic> PRs, and overlap warnings')
    .argument('[wiki]', 'wiki slug (default: cwd wiki or defaultWiki)')
    .addOption(
      new Option('--scope <scope>', 'filter draft scope').choices(['all', 'personal', 'learning']).default('all'),
    )
    .option('--topic <topic>', 'filter learning PRs to a specific topic')
    .option('--fetch', 'fetch origin before inspecting branches')
    .option('--json', 'output draft summary as JSON')
    .action(withErrors((wiki: string | undefined, opts: DraftListCliOpts) => listDraftsAction(wiki, opts)));

  addSelectorOptions(
    draft
      .command('create')
      .description('Create an unpublished draft article (defaults to --personal on user/<username>)')
      .argument('<target>', '"[wiki[/folder]:]slug"')
      .option('--title <title>', 'article display title')
      .option('-b, --body <markdown>', 'article body (default: a "# <title>" heading)')
      .option('-t, --tag <tag>', 'tag (repeatable, comma-separated)', collect, [])
      .addOption(
        new Option('--audience <audience>', 'visibility (default: public)').choices(['public', 'private', 'system']),
      )
      .addOption(
        new Option('--status <status>', 'publish status (default: draft)').choices([
          'draft',
          'published',
          'deprecated',
        ]),
      )
      .option('-m, --message <msg>', 'commit message when committing the draft')
      .addOption(new Option('--source <source>', 'commit trailer source').choices(['local', 'remote']))
      .option('--session <id>', 'commit trailer Diffwiki-Session identifier')
      .option('--commit', 'commit changes immediately on personal branch')
      .option('--no-push', 'keep shared learning draft commit local without pushing')
      .option('--json', 'output created draft summary as JSON'),
  ).action(withErrors((target: string, opts: DraftWriteCliOpts) => writeDraftAction(target, opts, true)));

  addSelectorOptions(
    draft
      .command('update')
      .description('Update an unpublished draft article (defaults to --personal on user/<username>)')
      .argument('<target>', '"[wiki[/folder]:]slug"')
      .option('--title <title>', 'set the display title without renaming the file')
      .option('-b, --body <markdown>', 'replace the article body')
      .option('-t, --tag <tag>', 'replace all tags (repeatable, comma-separated)', collect, [])
      .addOption(new Option('--audience <audience>', 'set visibility').choices(['public', 'private', 'system']))
      .addOption(new Option('--status <status>', 'set publish status').choices(['draft', 'published', 'deprecated']))
      .option('-m, --message <msg>', 'commit message when committing the draft')
      .addOption(new Option('--source <source>', 'commit trailer source').choices(['local', 'remote']))
      .option('--session <id>', 'commit trailer Diffwiki-Session identifier')
      .option('--commit', 'commit changes immediately on personal branch')
      .option('--no-push', 'keep shared learning draft commit local without pushing')
      .option('--json', 'output updated draft summary as JSON'),
  ).action(withErrors((target: string, opts: DraftWriteCliOpts) => writeDraftAction(target, opts, false)));

  addSelectorOptions(
    draft
      .command('edit')
      .description('Open a draft article in your editor (uses managed worktree for learning/* PRs)')
      .argument('<target>', '"[wiki[/folder]:]slug"')
      .option('--editor <cmd>', 'editor command (overrides config `editor`, $VISUAL, $EDITOR)'),
  ).action(withErrors((target: string, opts: DraftEditCliOpts) => editDraftAction(target, opts)));

  addSelectorOptions(
    draft
      .command('discard')
      .description('Revert an article back to published main on the selected draft branch (closes PR if empty)')
      .argument('<target>', '"[wiki[/folder]:]slug"')
      .option('-m, --message <msg>', 'commit message for the discard commit')
      .option('--json', 'output discard summary as JSON'),
  ).action(withErrors((target: string, opts: DraftDiscardCliOpts) => discardDraftAction(target, opts, false)));

  addSelectorOptions(
    draft
      .command('delete')
      .description('Remove an article from the selected draft branch (closes PR if empty)')
      .argument('<target>', '"[wiki[/folder]:]slug"')
      .option('-m, --message <msg>', 'commit message for the deletion commit')
      .option('--json', 'output delete summary as JSON'),
  ).action(withErrors((target: string, opts: DraftDiscardCliOpts) => discardDraftAction(target, opts, true)));

  addSelectorOptions(
    draft
      .command('publish')
      .description('Publish a single page into main via publish/<slug> PR and reconcile affected learning PRs')
      .argument('<target>', '"[wiki[/folder]:]slug"')
      .option('-m, --message <msg>', 'commit message for the published page')
      .option('--json', 'output publish summary as JSON'),
  ).action(withErrors((target: string, opts: DraftPublishCliOpts) => publishDraftAction(target, opts)));
}

/** Parse and validate mutually exclusive DraftSelector CLI flags (`--personal` default). */
export function parseDraftSelector(opts: SelectorCliOpts): DraftSelector {
  const chosen: string[] = [];
  if (opts.personal) chosen.push('--personal');
  if (opts.learning !== undefined) chosen.push('--learning');
  if (opts.pr !== undefined) chosen.push('--pr');
  if (opts.branch !== undefined) chosen.push('--branch');
  if (chosen.length > 1) {
    throw new InvalidTargetError(
      chosen.join(' '),
      'selector flags --personal, --learning, --pr, and --branch are mutually exclusive',
    );
  }
  if (opts.learning !== undefined) return { scope: 'learning', topic: opts.learning };
  if (opts.pr !== undefined) {
    const prNumber = Number.parseInt(opts.pr, 10);
    if (!Number.isInteger(prNumber) || prNumber <= 0) {
      throw new InvalidTargetError(opts.pr, 'expected a positive integer for --pr');
    }
    return { scope: 'pr', prNumber };
  }
  if (opts.branch !== undefined) return { scope: 'branch', branch: opts.branch };
  return { scope: 'personal' };
}

// helpers ---------------------------------------------------------------------

function addSelectorOptions(cmd: Command): Command {
  return cmd
    .option('--personal', 'target your personal user/<username> draft branch (default)')
    .option('--learning <topic>', 'target a shared learning/<topic> rolling PR branch')
    .option('--pr <number>', 'target an exact open pull request by number')
    .option('--branch <ref>', 'target an exact Git branch name');
}

async function listDraftsAction(wiki: string | undefined, opts: DraftListCliOpts): Promise<void> {
  const entry = await resolveDefaultWiki(wiki);
  const result = await listDrafts(entry.slug, {
    scope: opts.scope,
    topic: opts.topic,
    fetch: opts.fetch,
  });
  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(`Wiki "${result.wiki}" (base: ${result.baseBranch})`);
  if (opts.scope !== 'learning') {
    const out = result.personal.outOfDate ? ' [out of date]' : '';
    console.log(`  Personal (${result.personal.branch}${out}): ${result.personal.changedSlugs.length} changed page(s)`);
    for (const slug of result.personal.changedSlugs) console.log(`    - ${slug}`);
  }
  if (opts.scope !== 'personal') {
    console.log(`  Learning PRs: ${result.learning.length}`);
    for (const pr of result.learning) {
      const ref = pr.prNumber ? `PR #${pr.prNumber}` : pr.branch;
      console.log(`    - ${pr.topic} (${ref}): ${pr.changedSlugs.join(', ') || '(no page diffs)'}`);
    }
  }
  if (result.overlaps.length > 0) {
    console.log('  Overlap warnings:');
    for (const o of result.overlaps) {
      console.log(`    ! ${o.slug}: modified on ${o.branches.join(', ')}`);
    }
  }
}

async function writeDraftAction(target: string, opts: DraftWriteCliOpts, create: boolean): Promise<void> {
  const selector = parseDraftSelector(opts);
  const { wiki: rawWiki, title: slug } = parseAddTarget(target);
  const entry = await resolveDefaultWiki(rawWiki);
  const tagList = splitTags(opts.tag);
  if (
    !create &&
    opts.title === undefined &&
    opts.body === undefined &&
    tagList.length === 0 &&
    opts.audience === undefined &&
    opts.status === undefined
  ) {
    console.error('Nothing to update — pass --title, -b/--body, -t/--tag, --audience, and/or --status.');
    process.exitCode = 1;
    return;
  }

  const res = await writeDraftArticle(entry.slug, slug, {
    selector,
    create,
    title: opts.title,
    body: opts.body,
    ...(tagList.length > 0 ? { tags: tagList } : {}),
    audience: opts.audience,
    status: opts.status,
    message: opts.message,
    source: opts.source,
    sessionId: opts.session,
    commit: opts.commit,
    push: opts.push,
  });

  if (opts.json) {
    console.log(JSON.stringify(res, null, 2));
    return;
  }
  const prInfo = res.prNumber ? ` (PR #${res.prNumber}: ${res.prUrl})` : '';
  console.log(`${create ? 'Created' : 'Updated'} draft ${res.path} on ${res.branch}${prInfo}`);
}

async function editDraftAction(target: string, opts: DraftEditCliOpts): Promise<void> {
  const selector = parseDraftSelector(opts);
  const argv = await resolveEditorCommand(opts.editor);
  if (!argv) {
    console.error(
      'No editor set. Configure one: diffwiki config set editor "<cmd>" — or set $EDITOR, or pass --editor.',
    );
    process.exitCode = 1;
    return;
  }
  const { wiki: rawWiki, title: rawSlug } = parseAddTarget(target);
  const entry = await resolveDefaultWiki(rawWiki);
  const resolved = await resolveDraftRef(entry.slug, selector);
  const repoRoot = resolved.scope === 'personal' ? entry.repoRoot : await ensureManagedWorktree(entry, resolved.branch);
  const contentRoot = entry.subPath === '.' ? repoRoot : path.join(repoRoot, entry.subPath);
  const cleanSlug = rawSlug
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\/index\.mdx?$/i, '');
  const dest = path.join(contentRoot, cleanSlug, 'index.md');
  await fs.mkdir(path.dirname(dest), { recursive: true });

  const [cmd, ...args] = argv;
  console.log(`Opening draft ${dest} (${resolved.branch}) with ${argv.join(' ')}`);
  const code = await new Promise<number>((resolve) => {
    const child = spawn(cmd, [...args, dest], { stdio: 'inherit' });
    child.on('error', (err) => {
      console.error(`Could not launch editor "${cmd}": ${err.message}`);
      resolve(127);
    });
    child.on('exit', (c) => resolve(c ?? 0));
  });
  if (code !== 0) process.exitCode = code;
}

async function discardDraftAction(target: string, opts: DraftDiscardCliOpts, deleteArticle: boolean): Promise<void> {
  const selector = parseDraftSelector(opts);
  const { wiki: rawWiki, title: slug } = parseAddTarget(target);
  const entry = await resolveDefaultWiki(rawWiki);
  const res = await discardDraftArticle(entry.slug, slug, {
    selector,
    deleteArticle,
    message: opts.message,
  });
  if (opts.json) {
    console.log(JSON.stringify(res, null, 2));
    return;
  }
  const closed = res.prClosed ? ` and closed PR #${res.prNumber}` : '';
  console.log(`${res.action === 'deleted' ? 'Deleted' : 'Discarded'} ${res.slug} on ${res.branch}${closed}`);
}

async function publishDraftAction(target: string, opts: DraftPublishCliOpts): Promise<void> {
  const hasExplicitSelector =
    Boolean(opts.personal) || opts.learning !== undefined || opts.pr !== undefined || opts.branch !== undefined;
  const selector = hasExplicitSelector ? parseDraftSelector(opts) : undefined;
  const { wiki: rawWiki, title: slug } = parseAddTarget(target);
  const entry = await resolveDefaultWiki(rawWiki);

  const res = await publishPage(entry.slug, slug, {
    selector,
    message: opts.message,
  });

  if (opts.json) {
    console.log(JSON.stringify(res, null, 2));
    return;
  }
  if (res.status === 'pending-review') {
    console.log(`Opened publish PR #${res.prNumber} for ${res.slug} (awaiting review): ${res.prUrl}`);
  } else {
    const prNote = res.prNumber ? ` via PR #${res.prNumber}` : '';
    console.log(`Published ${res.slug} from ${res.sourceBranch} into main${prNote}.`);
    if (res.reconciledLearningBranches.length > 0) {
      console.log(`Reconciled learning PR(s): ${res.reconciledLearningBranches.join(', ')}`);
    }
  }
  for (const warning of res.brokenLinkWarnings) {
    console.error(`! warning: ${warning}`);
  }
}
