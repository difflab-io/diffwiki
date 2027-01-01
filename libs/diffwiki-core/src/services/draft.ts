/**
 * `CoreDraftService`: DI-friendly service for personal and shared learning PR
 * draft lifecycle (`resolveRef`, `list`, `write`, `pushLearningTopic`, `discard`).
 *
 * @module
 */

import { defaultCommandRunner, type CommandRunner } from '@diffwiki/tsutils/server/processx';
import { defineService, type BaseServiceDeps } from '@diffwiki/tsutils/service';
import type { ForgeAdapter } from '../forge';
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
  type WriteDraftArticleResult,
} from '../learning-pr';
import type { DiscardResult, DraftListResult, DraftSelector, LearningPushResult, ResolvedDraftRef } from '../types';
import { UserService, type UserServiceApi } from './user';

// types -----------------------------------------------------------------------

export interface CoreDraftServiceDeps extends BaseServiceDeps {
  readonly user: UserServiceApi;
  readonly runner: CommandRunner;
  readonly forge?: ForgeAdapter;
}

export interface CoreDraftServiceApi {
  resolveRef(wiki: string, selector?: DraftSelector, opts?: ResolveDraftRefOptions): Promise<ResolvedDraftRef>;
  list(wiki: string, opts?: ListDraftsOptions): Promise<DraftListResult>;
  write(wiki: string, slug: string, opts: WriteDraftArticleOptions): Promise<WriteDraftArticleResult>;
  pushLearningTopic(wiki: string, opts: PushLearningTopicOptions): Promise<LearningPushResult>;
  discard(wiki: string, slug: string, opts?: DiscardDraftArticleOptions): Promise<DiscardResult>;
}

// api -------------------------------------------------------------------------

export const CoreDraftService = defineService<CoreDraftServiceDeps, CoreDraftServiceApi>({
  name: 'draft',
  defaults: () => ({
    user: UserService.default,
    runner: defaultCommandRunner,
  }),
  create: ({ deps, logger }) => ({
    resolveRef: (wiki, selector, opts) =>
      resolveDraftRef(wiki, selector, { runner: deps.runner, forge: deps.forge, ...opts }),

    async list(wiki, opts) {
      const result = await listDrafts(wiki, { runner: deps.runner, forge: deps.forge, ...opts });
      logger.debug('draft.listed', {
        wiki,
        personalChanged: result.personal.changedSlugs.length,
        learningCount: result.learning.length,
        overlaps: result.overlaps.length,
      });
      return result;
    },

    async write(wiki, slug, opts) {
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

    async pushLearningTopic(wiki, opts) {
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

    async discard(wiki, slug, opts) {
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
  }),
});
