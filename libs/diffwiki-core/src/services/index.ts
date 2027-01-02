/**
 * Core service composition container (`createCoreServices`) wiring config,
 * store, user, article, meta, wiki, history, draft, publish, and sync services
 * with shared DI overrides (home, runner, forge, logger) for CLI, web UI,
 * hosted Difflab, and E2E/unit tests.
 *
 * @module
 */

import type { Logger } from '@diffwiki/tsutils/logx';
import { defaultCommandRunner, type CommandRunner } from '@diffwiki/tsutils/server/processx';
import { ConfigService, type ConfigServiceApi } from '../config';
import { tryResolveForge, type ForgeAdapter } from '../forge';
import { resolveHome, StoreService, type StoreServiceApi } from '../store';
import { ArticleService, type ArticleServiceApi } from './article';
import { CoreDraftService, type CoreDraftServiceApi } from './draft';
import { HistoryService, type HistoryServiceApi } from './history';
import { MetaService, type MetaServiceApi } from './meta';
import { PublishService, type PublishServiceApi } from './publish';
import { SyncService, type SyncServiceApi } from './sync';
import { UserService, type UserServiceApi } from './user';
import { CoreWikiService, type CoreWikiServiceApi } from './wiki';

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

export {
  evaluateContributionAccess,
  UserService,
  type EvaluateContributionAccessOptions,
  type EvaluateUserAbilitiesOptions,
  type InspectRepositoryPoliciesOptions,
  type ResolveUserIdentityOptions,
  type UserIdentity,
  type UserIdentitySource,
  type UserServiceApi,
  type UserServiceDeps,
  type UserWikiAbilities,
} from './user';
export { ArticleService, type ArticleServiceApi, type ArticleServiceDeps } from './article';
export { MetaService, type MetaServiceApi, type MetaServiceDeps } from './meta';
export { CoreWikiService, type CoreWikiServiceApi, type CoreWikiServiceDeps } from './wiki';
export { HistoryService, type HistoryServiceApi, type HistoryServiceDeps } from './history';
export { CoreDraftService, type CoreDraftServiceApi, type CoreDraftServiceDeps } from './draft';
export { PublishService, type PublishServiceApi, type PublishServiceDeps } from './publish';
export { SyncService, type SyncServiceApi, type SyncServiceDeps } from './sync';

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
