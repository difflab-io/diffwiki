/**
 * `MetaService`: DI-friendly domain service for colocated `.meta/` provenance
 * manifests, tracked/local learning records, indexing, and deprecation.
 *
 * Keeps provenance parsing and record management cleanly separated from `StoreService`.
 *
 * @module
 */

import { defineService, type BaseServiceDeps } from '@diffwiki/tsutils/service';
import {
  createMetaRecord,
  deprecateMetaRecord,
  ensureArticleMeta,
  ensureWikiMeta,
  initMeta,
  reindexMeta,
  type CreateMetaRecordOptions,
  type DeprecateMetaOptions,
  type MetaRecordResult,
  type MetaResult,
} from '../meta';
import type { WikiEntry } from '../types';

// types -----------------------------------------------------------------------

export type MetaServiceDeps = BaseServiceDeps;

export interface MetaServiceApi {
  ensureWikiMeta(entry: Pick<WikiEntry, 'slug' | 'path' | 'writable'>): Promise<string>;
  ensureArticleMeta(entry: Pick<WikiEntry, 'slug' | 'path' | 'writable'>, articlePath: string): Promise<string>;
  init(entries: Pick<WikiEntry, 'slug' | 'path' | 'writable'>[]): Promise<MetaResult>;
  reindex(wikiOrEntries?: string | Pick<WikiEntry, 'slug' | 'path' | 'writable'>[]): Promise<MetaResult>;
  createRecord(
    entry: Pick<WikiEntry, 'slug' | 'path' | 'writable'>,
    target: string | undefined,
    kind: string,
    content: string,
    opts?: CreateMetaRecordOptions,
  ): Promise<MetaRecordResult>;
  deprecateRecord(
    entry: Pick<WikiEntry, 'slug' | 'path' | 'writable'>,
    recordRelPath: string,
    opts?: DeprecateMetaOptions,
  ): Promise<MetaRecordResult>;
}

// api -------------------------------------------------------------------------

export const MetaService = defineService<MetaServiceDeps, MetaServiceApi>({
  name: 'meta',
  defaults: () => ({}),
  create: ({ logger }) => ({
    ensureWikiMeta: (entry) => ensureWikiMeta(entry),
    ensureArticleMeta: (entry, articlePath) => ensureArticleMeta(entry, articlePath),
    init: (entries) => initMeta(entries),
    reindex: (wikiOrEntries) => reindexMeta(wikiOrEntries),

    async createRecord(entry, target, kind, content, opts) {
      const rec = await createMetaRecord(entry, target, kind, content, opts);
      logger.debug('meta.record.created', { wiki: entry.slug, kind, path: rec.path });
      return rec;
    },

    async deprecateRecord(entry, recordRelPath, opts) {
      const rec = await deprecateMetaRecord(entry, recordRelPath, opts);
      logger.debug('meta.record.deprecated', { wiki: entry.slug, recordRelPath, supersededBy: opts?.supersededBy });
      return rec;
    },
  }),
});
