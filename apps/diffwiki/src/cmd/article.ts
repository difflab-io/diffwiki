import { Option, type Command } from 'commander';
import {
  createArticle,
  listPageHistory,
  parseAddTarget,
  readPageRevision,
  removeArticle,
  resolveDefaultWiki,
  updateArticle,
  type Audience,
  type PublishStatus,
} from 'diffwiki-core';
import { collect, splitTags, withErrors } from '../runtime';
import { editAction } from './shared';

// types -----------------------------------------------------------------------

interface ArticleMetaOpts {
  title?: string;
  body?: string;
  tag: string[];
  audience?: Audience;
  status?: PublishStatus;
}

interface ArticleHistoryOpts {
  limit?: string;
  sha?: string;
  ref?: string;
  json?: boolean;
}

// api -------------------------------------------------------------------------

export function registerArticleCommands(program: Command): void {
  const article = program.command('article').description('Manage articles (documents)');

  article
    .command('create')
    .description('Add a directory article (<slug>/index.md + .meta/) to a writable wiki')
    .argument('<target>', '"[wiki[/folder]:]title"')
    .option('-b, --body <markdown>', 'article body (default: a "# <title>" heading)')
    .option('-t, --tag <tag>', 'tag (repeatable, comma-separated)', collect, [])
    .addOption(
      new Option('--audience <audience>', 'visibility (default: public)').choices(['public', 'private', 'system']),
    )
    .addOption(
      new Option('--status <status>', 'publish status (default: published)').choices([
        'draft',
        'published',
        'deprecated',
      ]),
    )
    .action(withErrors((target: string, opts: ArticleMetaOpts) => createArticleAction(target, opts)));

  article
    .command('update')
    .description("Update an article's display title, body, tags, audience, and/or status")
    .argument('<target>', '"wiki[/folder]:slug"')
    .option('--title <title>', 'set the display title without renaming the file')
    .option('-b, --body <markdown>', 'replace the article body')
    .option('-t, --tag <tag>', 'replace all tags (repeatable, comma-separated)', collect, [])
    .addOption(new Option('--audience <audience>', 'set visibility').choices(['public', 'private', 'system']))
    .addOption(new Option('--status <status>', 'set publish status').choices(['draft', 'published', 'deprecated']))
    .action(withErrors((target: string, opts: ArticleMetaOpts) => updateArticleAction(target, opts)));

  article
    .command('remove')
    .description('Delete an article from a writable wiki')
    .argument('<target>', '"[wiki[/folder]:]slug"')
    .action(withErrors((target: string) => removeArticleAction(target)));

  article
    .command('edit')
    .description('Open an article in your editor — GUI not required')
    .argument('<target>', '"wiki:slug"')
    .option('--editor <cmd>', 'editor command (overrides config `editor`, $VISUAL, $EDITOR)')
    .action(withErrors((target: string, opts: { editor?: string }) => editAction(target, opts.editor)));

  article
    .command('history')
    .description('Show commit history or inspect a past revision with colocated .meta/records/')
    .argument('<target>', '"[wiki[/folder]:]slug"')
    .option('--limit <n>', 'maximum revisions to list (default: 50)')
    .option('--sha <sha>', 'inspect historical prose and provenance records at a specific commit SHA')
    .option('--ref <ref>', 'Git ref to inspect (defaults to published main)')
    .option('--json', 'output history or revision snapshot as JSON')
    .action(withErrors((target: string, opts: ArticleHistoryOpts) => historyArticleAction(target, opts)));
}

// helpers ---------------------------------------------------------------------

async function createArticleAction(target: string, opts: ArticleMetaOpts): Promise<void> {
  const article = await createArticle({
    target,
    tags: splitTags(opts.tag),
    body: opts.body,
    audience: opts.audience,
    status: opts.status,
  });
  console.log(article.path);
}

async function updateArticleAction(target: string, opts: ArticleMetaOpts): Promise<void> {
  const tagList = splitTags(opts.tag);
  const hasMeta = opts.audience !== undefined || opts.status !== undefined;
  if (opts.title === undefined && opts.body === undefined && tagList.length === 0 && !hasMeta) {
    console.error('Nothing to update — pass --title, -b/--body, -t/--tag, --audience, and/or --status.');
    process.exitCode = 1;
    return;
  }
  const article = await updateArticle(target, {
    title: opts.title,
    body: opts.body,
    ...(tagList.length ? { tags: tagList } : {}),
    audience: opts.audience,
    status: opts.status,
  });
  console.log(`Updated ${article.path}`);
}

async function removeArticleAction(target: string): Promise<void> {
  const removed = await removeArticle(target);
  console.log(`Removed ${removed}`);
}

async function historyArticleAction(target: string, opts: ArticleHistoryOpts): Promise<void> {
  const { wiki: rawWiki, title: slug } = parseAddTarget(target);
  const entry = await resolveDefaultWiki(rawWiki);

  if (opts.sha) {
    const snapshot = await readPageRevision(entry.slug, slug, opts.sha, { ref: opts.ref });
    if (!snapshot) {
      console.error(`Revision "${opts.sha}" not found for ${entry.slug}:${slug}`);
      process.exitCode = 1;
      return;
    }
    if (opts.json) {
      console.log(JSON.stringify(snapshot, null, 2));
      return;
    }
    const rev = snapshot.revision;
    console.log(`${rev.shortSha} ${rev.date} ${rev.authorName} — ${rev.subject}`);
    console.log(`Title: ${snapshot.doc.title}`);
    console.log('');
    console.log(snapshot.rawMarkdown.trimEnd());
    console.log('');
    console.log(`Provenance records (${snapshot.metaRecords.length}):`);
    for (const rec of snapshot.metaRecords) {
      const tag = rec.changeInCommit ? `[${rec.changeInCommit}] ` : '';
      const status = rec.status === 'deprecated' ? ' (deprecated)' : '';
      console.log(`  - ${tag}${rec.kind}: ${rec.title ?? rec.id}${status} (${rec.path})`);
    }
    return;
  }

  const parsedLimit = opts.limit ? Number.parseInt(opts.limit, 10) : undefined;
  const revisions = await listPageHistory(entry.slug, slug, {
    ref: opts.ref,
    limit: parsedLimit && Number.isFinite(parsedLimit) ? parsedLimit : undefined,
  });
  if (opts.json) {
    console.log(JSON.stringify(revisions, null, 2));
    return;
  }
  if (revisions.length === 0) {
    console.log(`No Git history found for ${entry.slug}:${slug}`);
    return;
  }
  for (const rev of revisions) {
    const pr = rev.prNumber && !rev.subject.includes(`#${rev.prNumber}`) ? ` (#${rev.prNumber})` : '';
    const meta = rev.metaChanged.length > 0 ? ` [meta: ${rev.metaChanged.length}]` : '';
    console.log(`${rev.shortSha}  ${rev.date.slice(0, 10)}  ${rev.authorName}  ${rev.subject}${pr}${meta}`);
  }
}
