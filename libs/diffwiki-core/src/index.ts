/**
 * diffwiki-core -- public API.
 *
 * Exports modular config (`diffwiki-core/config`), store (`diffwiki-core/store`),
 * user identity & policy (`UserService`), domain services (`createCoreServices`),
 * Git sync, drafts, publishing, version history, article CRUD, rendering, static
 * site builders, linting, and metadata. Search engines live in `diffwiki-search`;
 * link graphs live in `diffwiki-graph`; generic utilities live in `@diffwiki/tsutils`.
 *
 * @module
 */

import type { Logger } from '@diffwiki/tsutils/logx';
import { defaultCommandRunner, type CommandRunner } from '@diffwiki/tsutils/server/processx';
import { ArticleService, type ArticleServiceApi } from './articles';
import { ConfigService, type ConfigServiceApi } from './config';
import { tryResolveForge, type ForgeAdapter } from './forge';
import { HistoryService, type HistoryServiceApi } from './history';
import { CoreDraftService, type CoreDraftServiceApi } from './learning-pr';
import { MetaService, type MetaServiceApi } from './meta';
import { PublishService, type PublishServiceApi } from './publish';
import { resolveHome, StoreService, type StoreServiceApi } from './store';
import { SyncService, type SyncServiceApi } from './sync';
import { UserService, type UserServiceApi } from './user';
import { CoreWikiService, type CoreWikiServiceApi } from './wikis';

// types -----------------------------------------------------------------------

export interface CoreServicesOptions {
  readonly resolveHome?: () => string;
  readonly runner?: CommandRunner;
  readonly forge?: ForgeAdapter;
  readonly forgeFactory?: (remoteUrl: string, runner: CommandRunner) => ForgeAdapter | null;
  readonly logger?: Logger;
  readonly config?: ConfigServiceApi;
  readonly store?: StoreServiceApi;
  readonly user?: UserServiceApi;
  readonly articles?: ArticleServiceApi;
  readonly meta?: MetaServiceApi;
}

export interface CoreServices {
  readonly config: ConfigServiceApi;
  readonly store: StoreServiceApi;
  readonly user: UserServiceApi;
  readonly articles: ArticleServiceApi;
  readonly meta: MetaServiceApi;
  readonly wikis: CoreWikiServiceApi;
  readonly history: HistoryServiceApi;
  readonly drafts: CoreDraftServiceApi;
  readonly publish: PublishServiceApi;
  readonly sync: SyncServiceApi;
}

// api -------------------------------------------------------------------------

/**
 * Construct a cohesive, DI-wired set of core Diffwiki services sharing
 * `resolveHome`, `runner`, `forge`, `forgeFactory`, and `logger`.
 */
export function createCoreServices(options: CoreServicesOptions = {}): CoreServices {
  const homeResolver = options.resolveHome ?? resolveHome;
  const runner = options.runner ?? defaultCommandRunner;
  const forgeFactory = options.forgeFactory ?? ((url, r) => options.forge ?? tryResolveForge(url, r));

  const config = options.config ?? ConfigService.create({ resolveHome: homeResolver, runner, logger: options.logger });
  const store = options.store ?? StoreService.create({ resolveHome: homeResolver, logger: options.logger });
  const user = options.user ?? UserService.create({ config, runner, forgeFactory, logger: options.logger });
  const articles = options.articles ?? ArticleService.create({ logger: options.logger });
  const meta = options.meta ?? MetaService.create({ logger: options.logger });
  const wikis = CoreWikiService.create({ user, runner, forge: options.forge, logger: options.logger });
  const history = HistoryService.create({ runner, logger: options.logger });
  const drafts = CoreDraftService.create({ user, runner, forge: options.forge, logger: options.logger });
  const publish = PublishService.create({ user, runner, forge: options.forge, logger: options.logger });
  const sync = SyncService.create({ user, runner, forge: options.forge, logger: options.logger });

  return { config, store, user, articles, meta, wikis, history, drafts, publish, sync };
}

// Core types and errors
export * from './types';
export * from './errors';

// Submodules: config and store
export * from './config';
export * from './store';

// User identity, abilities, and repository policy checks
export * from './user';

// Templates and metadata
export {
  seedTemplates,
  refreshTemplates,
  inspectTemplateDrift,
  listTemplateShapes,
  listTemplates,
  type SeedResult,
  type TemplateInfo,
  type TemplateCategory,
  type RefreshTemplatesOptions,
} from './templates';
export * from './meta';

// Wikis, repo discovery, sync, drafts, publishing, and history
export * from './frontmatter';
export * from './wikis';
export * from './articles';
export * from './repo';
export * from './history';
export * from './worktrees';
export * from './learning-pr';
export * from './publish';
export * from './forge';
export * from './sync';
export * from './site';

// Diagnostics
export { doctor, type DoctorOptions } from './doctor';

// Linter
export { lintArticle, lintWikis } from './lint';
export type { LintLevel, LintFinding, LintFileResult, LintResult } from './lint';

// Content rendering and browsing
export * from './browse';
export * from './render';
