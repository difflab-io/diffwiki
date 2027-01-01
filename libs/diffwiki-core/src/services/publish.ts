/**
 * `PublishService`: DI-friendly service for single-page `publish/<slug>` PRs
 * and post-publish reconciliation of overlapping learning and personal drafts.
 *
 * @module
 */

import { defaultCommandRunner, type CommandRunner } from '@diffwiki/tsutils/server/processx';
import { defineService, type BaseServiceDeps } from '@diffwiki/tsutils/service';
import type { ForgeAdapter } from '../forge';
import { publishPage, type PublishPageOptions } from '../publish';
import type { PublishPageResult } from '../types';
import { UserService, type UserServiceApi } from './user';

// types -----------------------------------------------------------------------

export interface PublishServiceDeps extends BaseServiceDeps {
  readonly user: UserServiceApi;
  readonly runner: CommandRunner;
  readonly forge?: ForgeAdapter;
}

export interface PublishServiceApi {
  publishPage(wiki: string, slug: string, opts?: PublishPageOptions): Promise<PublishPageResult>;
}

// api -------------------------------------------------------------------------

export const PublishService = defineService<PublishServiceDeps, PublishServiceApi>({
  name: 'publish',
  defaults: () => ({
    user: UserService.default,
    runner: defaultCommandRunner,
  }),
  create: ({ deps, logger }) => ({
    async publishPage(wiki, slug, opts) {
      const result = await publishPage(wiki, slug, { runner: deps.runner, forge: deps.forge, ...opts });
      logger.debug('publish.page.completed', {
        wiki,
        slug,
        status: result.status,
        sourceBranch: result.sourceBranch,
        prNumber: result.prNumber,
        reconciled: result.reconciledLearningBranches.length,
        rebasedPersonal: result.rebasedPersonalBranch,
      });
      return result;
    },
  }),
});
