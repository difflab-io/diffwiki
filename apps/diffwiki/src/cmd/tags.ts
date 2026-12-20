import type { Command } from 'commander';
import { addTags, removeTags, setTags, type Article } from 'diffwiki-core';
import { splitTags, withErrors } from '../runtime';

// api -------------------------------------------------------------------------

export function registerTagsCommands(program: Command): void {
  const tags = program.command('tags').description("Manage an article's tags");

  const registerTagsSub = (
    name: string,
    description: string,
    fn: (target: string, tags: string[]) => Promise<Article>,
  ): void => {
    tags
      .command(name)
      .description(description)
      .argument('<target>', '"wiki[/folder]:slug"')
      .argument('<tags>', 'comma-separated tags')
      .action(withErrors((target: string, tagList: string) => tagsAction(fn, target, tagList)));
  };

  registerTagsSub('add', "Add to an article's tags", addTags);
  registerTagsSub('remove', "Remove from an article's tags", removeTags);
  registerTagsSub('set', "Replace an article's tags", setTags);
}

// helpers ---------------------------------------------------------------------

async function tagsAction(
  fn: (target: string, tags: string[]) => Promise<Article>,
  target: string,
  tags: string,
): Promise<void> {
  const article = await fn(target, splitTags([tags]));
  console.log(`${article.path} -> tags: ${article.tags.join(', ') || '(none)'}`);
}
