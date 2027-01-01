/**
 * `SyncService`: DI-friendly service for single-wiki and batch Git sync
 * (`link`, `pull`, `push`, `sync`, `status`).
 *
 * @module
 */

import { defaultCommandRunner, type CommandRunner } from '@diffwiki/tsutils/server/processx';
import { defineService, type BaseServiceDeps } from '@diffwiki/tsutils/service';
import type { ForgeAdapter } from '../forge';
import {
  allWikisSyncStatus,
  linkWiki,
  pullAllWikis,
  pullWiki,
  pushAllWikis,
  pushWiki,
  syncAllWikis,
  syncWiki,
  wikiSyncStatus,
  type BatchPullResult,
  type BatchPushResult,
  type BatchSyncResult,
  type LinkOptions,
  type LinkResult,
  type PullOptions,
  type PullResult,
  type PushOptions,
  type PushResult,
  type SyncOptions,
  type SyncResult,
  type SyncStatusOptions,
  type SyncStatusResult,
} from '../sync';
import { UserService, type UserServiceApi } from './user';

// types -----------------------------------------------------------------------

export interface SyncServiceDeps extends BaseServiceDeps {
  readonly user: UserServiceApi;
  readonly runner: CommandRunner;
  readonly forge?: ForgeAdapter;
}

export interface SyncServiceApi {
  link(wiki: string | undefined, opts: LinkOptions): Promise<LinkResult>;
  pull(wiki: string, opts?: PullOptions): Promise<PullResult>;
  pullAll(opts?: PullOptions): Promise<BatchPullResult>;
  push(wiki: string, opts?: PushOptions): Promise<PushResult>;
  pushAll(opts?: PushOptions): Promise<BatchPushResult>;
  sync(wiki: string, opts?: SyncOptions): Promise<SyncResult>;
  syncAll(opts?: SyncOptions): Promise<BatchSyncResult>;
  status(wiki: string, opts?: SyncStatusOptions): Promise<SyncStatusResult>;
  statusAll(opts?: SyncStatusOptions): Promise<SyncStatusResult[]>;
}

// api -------------------------------------------------------------------------

export const SyncService = defineService<SyncServiceDeps, SyncServiceApi>({
  name: 'sync',
  defaults: () => ({
    user: UserService.default,
    runner: defaultCommandRunner,
  }),
  create: ({ deps, logger }) => ({
    async link(wiki, opts) {
      const res = await linkWiki(wiki, { runner: deps.runner, forge: deps.forge, ...opts });
      logger.debug('sync.linked', { wiki: res.wiki, branch: res.branch });
      return res;
    },

    async pull(wiki, opts) {
      const res = await pullWiki(wiki, { runner: deps.runner, ...opts });
      logger.debug('sync.pulled', { wiki: res.wiki, branch: res.branch, rebased: res.rebased });
      return res;
    },

    pullAll: (opts) => pullAllWikis({ runner: deps.runner, ...opts }),

    async push(wiki, opts) {
      const res = await pushWiki(wiki, { runner: deps.runner, forge: deps.forge, ...opts });
      logger.debug('sync.pushed', { wiki: res.wiki, branch: res.branch, pushed: res.pushed, prNumber: res.prNumber });
      return res;
    },

    pushAll: (opts) => pushAllWikis({ runner: deps.runner, forge: deps.forge, ...opts }),

    async sync(wiki, opts) {
      const res = await syncWiki(wiki, { runner: deps.runner, forge: deps.forge, ...opts });
      logger.debug('sync.completed', { wiki: res.wiki, skippedPushReason: res.skippedPushReason });
      return res;
    },

    syncAll: (opts) => syncAllWikis({ runner: deps.runner, forge: deps.forge, ...opts }),
    status: (wiki, opts) => wikiSyncStatus(wiki, { runner: deps.runner, forge: deps.forge, ...opts }),
    statusAll: (opts) => allWikisSyncStatus({ runner: deps.runner, forge: deps.forge, ...opts }),
  }),
});
