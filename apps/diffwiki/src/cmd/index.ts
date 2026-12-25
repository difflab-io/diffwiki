import type { Command } from 'commander';
import { registerArticleCommands } from './article';
import { registerConfigCommands } from './config';
import { registerContextCommands } from './context';
import { registerDoctorCommands } from './doctor';
import { registerDraftCommands } from './draft';
import { registerLintCommands } from './lint';
import { registerMetaCommands } from './meta';
import { registerMigrateCommands } from './migrate';
import { registerSearchCommands } from './search';
import { registerSiteCommands } from './site';
import { registerSyncCommands } from './sync';
import { registerTagsCommands } from './tags';
import { registerTemplatesCommands } from './templates';
import { registerUiCommands } from './ui';
import { registerUpdateCommands } from './update';
import { registerWikiCommands } from './wiki';

// api -------------------------------------------------------------------------

export function registerCommands(program: Command): void {
  registerWikiCommands(program);
  registerSyncCommands(program);
  registerArticleCommands(program);
  registerDraftCommands(program);
  registerTagsCommands(program);
  registerSearchCommands(program);
  registerSiteCommands(program);
  registerUiCommands(program);
  registerContextCommands(program);
  registerMetaCommands(program);
  registerTemplatesCommands(program);
  registerConfigCommands(program);
  registerUpdateCommands(program);
  registerMigrateCommands(program);
  registerDoctorCommands(program);
  registerLintCommands(program);
}
