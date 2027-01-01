/**
 * `CoreWikiService`: DI-friendly service for discovering, adding, opening,
 * initializing, refreshing, and removing wikis.
 *
 * @module
 */

import { defaultCommandRunner, type CommandRunner } from '@diffwiki/tsutils/server/processx';
import { defineService, type BaseServiceDeps } from '@diffwiki/tsutils/service';
import type { ForgeAdapter } from '../forge';
import {
  addWiki,
  findWiki,
  findWikiById,
  findWikiByRemote,
  initWiki,
  listWikis,
  openWikiByUrl,
  refreshWiki,
  removeWiki,
  resolveDefaultWiki,
  type AddWikiOptions,
  type InitWikiOptions,
  type OpenWikiUrlOptions,
  type OpenWikiUrlResult,
  type RefreshWikiOptions,
  type RemoveWikiOptions,
} from '../wikis';
import type { WikiEntry } from '../types';
import { UserService, type UserServiceApi } from './user';

// types -----------------------------------------------------------------------

export interface CoreWikiServiceDeps extends BaseServiceDeps {
  readonly user: UserServiceApi;
  readonly runner: CommandRunner;
  readonly forge?: ForgeAdapter;
}

export interface CoreWikiServiceApi {
  list(): Promise<WikiEntry[]>;
  find(slug: string): Promise<WikiEntry | undefined>;
  findById(id: string): Promise<WikiEntry | undefined>;
  findByRemote(remoteUrl: string, subPath?: string): Promise<WikiEntry | undefined>;
  resolveDefault(explicitSlug?: string): Promise<WikiEntry>;
  add(opts: AddWikiOptions): Promise<WikiEntry>;
  openByUrl(opts: OpenWikiUrlOptions): Promise<OpenWikiUrlResult>;
  init(opts: InitWikiOptions): Promise<WikiEntry>;
  refresh(slug?: string, opts?: RefreshWikiOptions): Promise<WikiEntry[]>;
  remove(slug: string, opts?: RemoveWikiOptions): Promise<WikiEntry>;
}

// api -------------------------------------------------------------------------

export const CoreWikiService = defineService<CoreWikiServiceDeps, CoreWikiServiceApi>({
  name: 'wiki',
  defaults: () => ({
    user: UserService.default,
    runner: defaultCommandRunner,
  }),
  create: ({ deps, logger }) => ({
    list: () => listWikis(),
    find: (slug) => findWiki(slug),
    findById: (id) => findWikiById(id),
    findByRemote: (remoteUrl, subPath) => findWikiByRemote(remoteUrl, subPath),
    resolveDefault: (explicitSlug) => resolveDefaultWiki(explicitSlug),

    async add(opts) {
      const entry = await addWiki({ runner: deps.runner, forge: deps.forge, ...opts });
      logger.debug('wiki.added', { slug: entry.slug, kind: entry.source.kind, writable: entry.writable });
      return entry;
    },

    async openByUrl(opts) {
      const result = await openWikiByUrl({ runner: deps.runner, forge: deps.forge, ...opts });
      logger.debug('wiki.opened_by_url', { slug: result.wiki.slug, created: result.created });
      return result;
    },

    async init(opts) {
      const entry = await initWiki({ runner: deps.runner, ...opts });
      logger.debug('wiki.initialized', { slug: entry.slug, path: entry.path });
      return entry;
    },

    async refresh(slug, opts) {
      const refreshed = await refreshWiki(slug, { runner: deps.runner, forge: deps.forge, ...opts });
      logger.debug('wiki.refreshed', { slug: slug ?? 'all', count: refreshed.length });
      return refreshed;
    },

    async remove(slug, opts) {
      const removed = await removeWiki(slug, { runner: deps.runner, ...opts });
      logger.debug('wiki.removed', { slug, deleteClone: Boolean(opts?.deleteClone) });
      return removed;
    },
  }),
});
