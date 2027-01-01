/**
 * `HistoryService`: DI-friendly service for checkout-free page commit history,
 * historical `.meta/records/` snapshots, and `.meta/artifacts/*` reads.
 *
 * @module
 */

import { defaultCommandRunner, type CommandRunner } from '@diffwiki/tsutils/server/processx';
import { defineService, type BaseServiceDeps } from '@diffwiki/tsutils/service';
import {
  invalidateHistoryCache,
  listPageHistory,
  readPageAtRef,
  readPageMetaArtifact,
  readPageMetaRecords,
  readPageRevision,
  resolvePublishedRef,
  type ListPageHistoryOptions,
  type MetaArtifactData,
  type PageMetaRecordsResult,
  type ReadPageAtRefOptions,
  type ReadPageMetaArtifactOptions,
  type ReadPageMetaOptions,
  type ReadPageRevisionOptions,
} from '../history';
import type { PageData, PageRevisionSnapshot, PageRevisionSummary, WikiEntry } from '../types';

// types -----------------------------------------------------------------------

export interface HistoryServiceDeps extends BaseServiceDeps {
  readonly runner: CommandRunner;
}

export interface HistoryServiceApi {
  invalidateCache(): void;
  resolvePublishedRef(entry: Pick<WikiEntry, 'repoRoot' | 'source'>): Promise<string | undefined>;
  listHistory(wiki: string, slug: string, opts?: ListPageHistoryOptions): Promise<PageRevisionSummary[]>;
  readRevision(
    wiki: string,
    slug: string,
    sha: string,
    opts?: ReadPageRevisionOptions,
  ): Promise<PageRevisionSnapshot | null>;
  readMetaRecords(wiki: string, slug: string, opts?: ReadPageMetaOptions): Promise<PageMetaRecordsResult>;
  readMetaArtifact(
    wiki: string,
    slug: string,
    artifactPath: string,
    opts?: ReadPageMetaArtifactOptions,
  ): Promise<MetaArtifactData | null>;
  readAtRef(wiki: string, slug: string, ref: string, opts?: ReadPageAtRefOptions): Promise<PageData | null>;
}

// api -------------------------------------------------------------------------

export const HistoryService = defineService<HistoryServiceDeps, HistoryServiceApi>({
  name: 'history',
  defaults: () => ({
    runner: defaultCommandRunner,
  }),
  create: ({ deps, logger }) => ({
    invalidateCache() {
      invalidateHistoryCache();
      logger.debug('history.cache.invalidated');
    },

    resolvePublishedRef: (entry) => resolvePublishedRef(entry, deps.runner),

    async listHistory(wiki, slug, opts) {
      const revisions = await listPageHistory(wiki, slug, { runner: deps.runner, ...opts });
      logger.debug('history.listed', { wiki, slug, count: revisions.length });
      return revisions;
    },

    async readRevision(wiki, slug, sha, opts) {
      const snap = await readPageRevision(wiki, slug, sha, { runner: deps.runner, ...opts });
      logger.debug('history.revision.read', {
        wiki,
        slug,
        sha,
        found: snap !== null,
        metaCount: snap?.metaRecords.length ?? 0,
      });
      return snap;
    },

    async readMetaRecords(wiki, slug, opts) {
      const res = await readPageMetaRecords(wiki, slug, { runner: deps.runner, ...opts });
      logger.debug('history.meta.read', {
        wiki,
        slug,
        ref: res.ref,
        count: res.records.length,
        fromDisk: res.fromDisk,
      });
      return res;
    },

    async readMetaArtifact(wiki, slug, artifactPath, opts) {
      const artifact = await readPageMetaArtifact(wiki, slug, artifactPath, { runner: deps.runner, ...opts });
      logger.debug('history.artifact.read', {
        wiki,
        slug,
        artifactPath,
        found: artifact !== null,
        bytes: artifact?.bytes.byteLength ?? 0,
      });
      return artifact;
    },

    async readAtRef(wiki, slug, ref, opts) {
      const page = await readPageAtRef(wiki, slug, ref, { runner: deps.runner, ...opts });
      logger.debug('history.page_at_ref.read', { wiki, slug, ref, found: page !== null });
      return page;
    },
  }),
});
