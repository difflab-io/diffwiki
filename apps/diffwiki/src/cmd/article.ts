import { Option, type Command } from 'commander';
import { createArticle, removeArticle, updateArticle, type Audience, type PublishStatus } from 'diffwiki-core';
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
