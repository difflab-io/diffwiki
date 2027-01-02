/**
 * `CoreDraftService`: DI-friendly service for draft targeting, listing,
 * writing, rolling `learning/<topic>` PR pushes, discarding, and single-page
 * publishing with post-publish reconciliation.
 *
 * @module
 */

import { defineService, type BaseServiceDeps, type ServiceInstance } from '@diffwiki/tsutils/service';
import { defaultCommandRunner, type CommandRunner, type ForgeAdapter } from '../forge';
import type { DraftSelector } from '../types';
import { UserService, type UserServiceApi } from '../user';
import {
  discardDraftArticle,
  listDrafts,
  pushLearningTopic,
  resolveDraftRef,
  writeDraftArticle,
  type DiscardDraftArticleOptions,
  type ListDraftsOptions,
  type PushLearningTopicOptions,
  type ResolveDraftRefOptions,
  type WriteDraftArticleOptions,
} from './drafts';
import { publishPage, type PublishPageOptions } from './publish';

// types -----------------------------------------------------------------------

export interface CoreDraftServiceDeps extends BaseServiceDeps {
  readonly user: UserServiceApi;
  readonly runner: CommandRunner;
  readonly forge?: ForgeAdapter;
}

export type CoreDraftServiceApi = ServiceInstance<typeof CoreDraftService>;

// api -------------------------------------------------------------------------

export const CoreDraftService = defineService({
  name: 'draft',
  defaults: (): CoreDraftServiceDeps => ({
    user: UserService.default,
    runner: defaultCommandRunner,
  }),
  create: ({ deps, logger }) => ({
    resolveRef: (wiki: string, selector?: DraftSelector, opts?: ResolveDraftRefOptions) =>
      resolveDraftRef(wiki, selector, { runner: deps.runner, forge: deps.forge, ...opts }),

    async list(wiki: string, opts?: ListDraftsOptions) {
      const result = await listDrafts(wiki, { runner: deps.runner, forge: deps.forge, ...opts });
      logger.debug('draft.listed', {
        wiki,
        personalChanged: result.personal.changedSlugs.length,
        learningCount: result.learning.length,
        overlaps: result.overlaps.length,
      });
      return result;
    },

    async write(wiki: string, slug: string, opts: WriteDraftArticleOptions) {
      const result = await writeDraftArticle(wiki, slug, { runner: deps.runner, forge: deps.forge, ...opts });
      logger.debug('draft.written', {
        wiki,
        slug,
        branch: result.branch,
        scope: result.scope,
        pushed: result.pushed,
        prNumber: result.prNumber,
      });
      return result;
    },

    async pushLearningTopic(wiki: string, opts: PushLearningTopicOptions) {
      const result = await pushLearningTopic(wiki, { runner: deps.runner, forge: deps.forge, ...opts });
      logger.debug('draft.learning_topic.pushed', {
        wiki,
        topic: opts.topic,
        branch: result.branch,
        pushed: result.pushed,
        prNumber: result.prNumber,
      });
      return result;
    },

    async discard(wiki: string, slug: string, opts?: DiscardDraftArticleOptions) {
      const result = await discardDraftArticle(wiki, slug, { runner: deps.runner, forge: deps.forge, ...opts });
      logger.debug('draft.discarded', {
        wiki,
        slug,
        branch: result.branch,
        action: result.action,
        prClosed: result.prClosed,
      });
      return result;
    },

    async publishPage(wiki: string, slug: string, opts?: PublishPageOptions) {
      const result = await publishPage(wiki, slug, { runner: deps.runner, forge: deps.forge, ...opts });
      logger.debug('draft.publish.completed', {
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
