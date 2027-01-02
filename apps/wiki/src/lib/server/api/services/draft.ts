import fs from 'node:fs/promises';
import path from 'node:path';
import { createLibLogger } from '@diffwiki/tsutils/logx';
import { currentBranch, gitRevParse, gitShow, invalidateTimestampCache } from '@diffwiki/tsutils/server/gitx';
import type { Logger } from '@logtape/logtape';
import {
  discardDraftArticle,
  findWiki,
  listDrafts,
  parseArticle,
  publishPage,
  readPageAtRef,
  readPageMetaArtifact,
  readPageMetaRecords,
  resolveDraftRef,
  resolvePage,
  WikiNotFoundError,
  writeDraftArticle,
  type Audience,
  type DiscardResult,
  type DocData,
  type DraftListResult,
  type DraftSelector,
  type ForgeAdapter,
  type MetaArtifactData,
  type PageData,
  type PageMetaRecordsResult,
  type PublishPageResult,
  type PublishStatus,
  type WikiEntry,
} from 'diffwiki-core';
import { invalidateLinkGraph } from 'diffwiki-graph/server';
import type { ActorContext } from '../types';

// types -----------------------------------------------------------------------

export type { DocData };

export interface DraftPageSnapshot {
  page: PageData;
  rawMarkdown: string;
  body: string;
  title: string;
  tags: string[];
  audience: Audience;
  status: PublishStatus;
  format: 'md' | 'mdx';
  branch: string;
  scope: 'personal' | 'learning' | 'branch';
  prNumber?: number;
  baseSha?: string;
}

export interface SaveDraftInput {
  title?: string;
  body: string;
  tags?: string[];
  audience?: Audience;
  status?: PublishStatus;
  selector?: DraftSelector;
  baseSha?: string;
  message?: string;
}

export interface SaveDraftResponse {
  branch: string;
  scope: 'personal' | 'learning' | 'branch';
  prNumber?: number;
  prUrl?: string;
  commitSha?: string;
  baseSha?: string;
  doc: PageData | null;
  rawMarkdown: string;
  body: string;
  title: string;
  tags: string[];
  audience: Audience;
  status: PublishStatus;
  format: 'md' | 'mdx';
}

export interface DraftServiceOptions {
  readonly isStatic?: () => boolean;
  readonly findWiki?: typeof findWiki;
  readonly listDrafts?: typeof listDrafts;
  readonly resolveDraftRef?: typeof resolveDraftRef;
  readonly readPageAtRef?: typeof readPageAtRef;
  readonly readPageMetaArtifact?: typeof readPageMetaArtifact;
  readonly readPageMetaRecords?: typeof readPageMetaRecords;
  readonly resolvePage?: typeof resolvePage;
  readonly writeDraftArticle?: typeof writeDraftArticle;
  readonly discardDraftArticle?: typeof discardDraftArticle;
  readonly publishPage?: typeof publishPage;
  readonly invalidateLinkGraph?: typeof invalidateLinkGraph;
  readonly invalidateTimestampCache?: typeof invalidateTimestampCache;
  readonly gitRevParse?: typeof gitRevParse;
  readonly gitShow?: typeof gitShow;
  readonly currentBranch?: typeof currentBranch;
  readonly forgeFactory?: (wiki: WikiEntry, actor?: ActorContext) => ForgeAdapter | undefined;
  readonly logger?: Logger;
}

// api -------------------------------------------------------------------------

/** App-level draft service coordinating checkout-free draft reads, optimistic concurrency writes, discards, and single-page publishes. */
export class DraftService {
  private readonly isStaticFn: () => boolean;
  private readonly findWikiFn: typeof findWiki;
  private readonly listDraftsFn: typeof listDrafts;
  private readonly resolveDraftRefFn: typeof resolveDraftRef;
  private readonly readPageAtRefFn: typeof readPageAtRef;
  private readonly readPageMetaArtifactFn: typeof readPageMetaArtifact;
  private readonly readPageMetaRecordsFn: typeof readPageMetaRecords;
  private readonly resolvePageFn: typeof resolvePage;
  private readonly writeDraftArticleFn: typeof writeDraftArticle;
  private readonly discardDraftArticleFn: typeof discardDraftArticle;
  private readonly publishPageFn: typeof publishPage;
  private readonly invalidateLinkGraphFn: typeof invalidateLinkGraph;
  private readonly invalidateTimestampCacheFn: typeof invalidateTimestampCache;
  private readonly gitRevParseFn: typeof gitRevParse;
  private readonly gitShowFn: typeof gitShow;
  private readonly currentBranchFn: typeof currentBranch;
  private readonly forgeFactory?: (wiki: WikiEntry, actor?: ActorContext) => ForgeAdapter | undefined;
  private readonly logger: Logger;
  private listCache = new Map<string, { value: DraftListResult; expiresAt: number }>();
  private listInFlight = new Map<string, Promise<DraftListResult>>();

  constructor(options: DraftServiceOptions = {}) {
    this.isStaticFn = options.isStatic ?? isStaticBuild;
    this.findWikiFn = options.findWiki ?? findWiki;
    this.listDraftsFn = options.listDrafts ?? listDrafts;
    this.resolveDraftRefFn = options.resolveDraftRef ?? resolveDraftRef;
    this.readPageAtRefFn = options.readPageAtRef ?? readPageAtRef;
    this.readPageMetaArtifactFn = options.readPageMetaArtifact ?? readPageMetaArtifact;
    this.readPageMetaRecordsFn = options.readPageMetaRecords ?? readPageMetaRecords;
    this.resolvePageFn = options.resolvePage ?? resolvePage;
    this.writeDraftArticleFn = options.writeDraftArticle ?? writeDraftArticle;
    this.discardDraftArticleFn = options.discardDraftArticle ?? discardDraftArticle;
    this.publishPageFn = options.publishPage ?? publishPage;
    this.invalidateLinkGraphFn = options.invalidateLinkGraph ?? invalidateLinkGraph;
    this.invalidateTimestampCacheFn = options.invalidateTimestampCache ?? invalidateTimestampCache;
    this.gitRevParseFn = options.gitRevParse ?? gitRevParse;
    this.gitShowFn = options.gitShow ?? gitShow;
    this.currentBranchFn = options.currentBranch ?? currentBranch;
    this.forgeFactory = options.forgeFactory;
    this.logger = options.logger ?? createLibLogger('diffwiki', 'drafts');
  }

  isStatic(): boolean {
    return this.isStaticFn();
  }

  async list(
    wiki: string,
    opts?: { scope?: 'all' | 'personal' | 'learning'; topic?: string; fetch?: boolean },
    actor?: ActorContext,
  ): Promise<DraftListResult> {
    const cacheKey = `${wiki}:${opts?.scope ?? 'all'}:${opts?.topic ?? ''}:${actor?.username ?? ''}`;
    if (!opts?.fetch) {
      const hit = this.listCache.get(cacheKey);
      if (hit && hit.expiresAt > Date.now()) return hit.value;
      const pending = this.listInFlight.get(cacheKey);
      if (pending) return pending;
    }

    const work = (async () => {
      const entry = await this.requireEntry(wiki);
      const forge = this.forgeFactory?.(entry, actor);
      const result = await this.listDraftsFn(wiki, {
        scope: opts?.scope,
        topic: opts?.topic,
        fetch: opts?.fetch,
        forge,
      });
      this.listCache.set(cacheKey, { value: result, expiresAt: Date.now() + DRAFT_LIST_TTL_MS });
      this.logger.debug('listed drafts', {
        wiki,
        personalChanges: result.personal.changedSlugs.length,
        learningPrs: result.learning.length,
        overlaps: result.overlaps.length,
      });
      return result;
    })().finally(() => {
      this.listInFlight.delete(cacheKey);
    });

    this.listInFlight.set(cacheKey, work);
    return work;
  }

  invalidateDraftList(wiki?: string): void {
    if (!wiki) {
      this.listCache.clear();
      return;
    }
    const prefix = `${wiki}:`;
    for (const key of this.listCache.keys()) {
      if (key.startsWith(prefix)) this.listCache.delete(key);
    }
  }

  async readDraft(
    wiki: string,
    slug: string,
    selector: DraftSelector,
    actor?: ActorContext,
  ): Promise<DraftPageSnapshot | null> {
    const entry = await this.requireEntry(wiki);
    const forge = this.forgeFactory?.(entry, actor);
    const resolved = await this.resolveDraftRefFn(wiki, selector, { forge });
    const cleanSlug = normalizeRouteSlug(slug);

    const remoteRef = `refs/remotes/origin/${resolved.branch}`;
    const localRef = `refs/heads/${resolved.branch}`;
    const hasLocalRef = Boolean(await this.gitRevParseFn(entry.repoRoot, localRef));
    const targetRef = hasLocalRef
      ? localRef
      : (await this.gitRevParseFn(entry.repoRoot, remoteRef))
        ? remoteRef
        : 'HEAD';

    const baseSha = await this.gitRevParseFn(entry.repoRoot, targetRef);
    let page: PageData | null = null;
    let rawMarkdown = '';
    let format: 'md' | 'mdx' = 'md';

    if (resolved.scope === 'personal') {
      const checkedOut = await this.currentBranchFn(entry.repoRoot).catch(() => undefined);
      const canUseDisk = !hasLocalRef || checkedOut === resolved.branch;
      if (canUseDisk) {
        const diskPath = await findDiskArticlePath(entry.path, cleanSlug);
        if (diskPath) {
          rawMarkdown = await fs.readFile(diskPath, 'utf8');
          format = diskPath.endsWith('.mdx') ? 'mdx' : 'md';
          page = await this.resolvePageFn(wiki, cleanSlug);
        }
      }
    }

    if (!page) {
      page = await this.readPageAtRefFn(wiki, cleanSlug, targetRef);
      if (page?.kind === 'doc') {
        const refRead = await readRefArticleMarkdown(
          entry.repoRoot,
          targetRef,
          entry.subPath,
          cleanSlug,
          this.gitShowFn,
        );
        if (refRead) {
          rawMarkdown = refRead.text;
          format = refRead.format;
        }
      }
    }

    if (!page) return null;
    const parsed = rawMarkdown
      ? parseArticle(rawMarkdown)
      : {
          title: page.title,
          tags: page.kind === 'doc' ? page.tags : [],
          audience: (page.kind === 'doc' ? page.audience : undefined) ?? ('public' as Audience),
          status: (page.kind === 'doc' ? page.status : undefined) ?? ('published' as PublishStatus),
          body: '',
        };
    return {
      page,
      rawMarkdown,
      body: parsed.body,
      title: parsed.title || page.title,
      tags: parsed.tags,
      audience: parsed.audience,
      status: parsed.status,
      format,
      branch: resolved.branch,
      scope: resolved.scope,
      ...(resolved.prNumber !== undefined ? { prNumber: resolved.prNumber } : {}),
      ...(baseSha ? { baseSha } : {}),
    };
  }

  async readDraftMeta(
    wiki: string,
    slug: string,
    selector: DraftSelector,
    actor?: ActorContext,
    artifactQuery?: string,
  ): Promise<PageMetaRecordsResult> {
    const entry = await this.requireEntry(wiki);
    const forge = this.forgeFactory?.(entry, actor);
    const resolved = await this.resolveDraftRefFn(wiki, selector, { forge });
    const targetRef = await this.resolveBranchTargetRef(entry.repoRoot, resolved.branch);
    const result = await this.readPageMetaRecordsFn(wiki, slug, {
      ref: targetRef,
      allowDiskFallback: resolved.scope === 'personal',
      ...(artifactQuery ? { artifactQuery } : {}),
    });
    return {
      ...result,
      ref: resolved.prNumber ? `PR #${resolved.prNumber} (${resolved.branch})` : resolved.branch,
    };
  }

  async readDraftMetaArtifact(
    wiki: string,
    slug: string,
    artifactPath: string,
    selector: DraftSelector,
    actor?: ActorContext,
  ): Promise<MetaArtifactData | null> {
    const entry = await this.requireEntry(wiki);
    const forge = this.forgeFactory?.(entry, actor);
    const resolved = await this.resolveDraftRefFn(wiki, selector, { forge });
    const targetRef = await this.resolveBranchTargetRef(entry.repoRoot, resolved.branch);
    return this.readPageMetaArtifactFn(wiki, slug, artifactPath, {
      ref: targetRef,
      allowDiskFallback: resolved.scope === 'personal',
    });
  }

  private async resolveBranchTargetRef(repoRoot: string, branch: string): Promise<string> {
    const localRef = `refs/heads/${branch}`;
    if (await this.gitRevParseFn(repoRoot, localRef)) return localRef;
    const remoteRef = `refs/remotes/origin/${branch}`;
    if (await this.gitRevParseFn(repoRoot, remoteRef)) return remoteRef;
    return 'HEAD';
  }

  async saveDraft(wiki: string, slug: string, input: SaveDraftInput, actor?: ActorContext): Promise<SaveDraftResponse> {
    const entry = await this.requireEntry(wiki);
    const forge = this.forgeFactory?.(entry, actor);
    const cleanSlug = normalizeRouteSlug(slug);
    const written = await this.writeDraftArticleFn(wiki, slug || 'index.md', {
      selector: input.selector ?? { scope: 'personal' },
      title: input.title,
      body: input.body,
      tags: input.tags,
      audience: input.audience,
      status: input.status,
      baseSha: input.baseSha,
      message: input.message,
      commit: true,
      push: (input.selector?.scope ?? 'personal') !== 'personal',
      actor: actor?.username,
      forge,
    });

    this.invalidateLinkGraphFn();
    this.invalidateTimestampCacheFn(entry.repoRoot);
    this.invalidateDraftList(wiki);

    const doc = written.baseSha
      ? await this.readPageAtRefFn(wiki, cleanSlug, written.baseSha).catch(() => null)
      : await this.resolvePageFn(wiki, cleanSlug).catch(() => null);

    let rawMarkdown = '';
    let format: 'md' | 'mdx' = written.path.endsWith('.mdx') ? 'mdx' : 'md';
    try {
      rawMarkdown = await fs.readFile(written.path, 'utf8');
    } catch {
      if (written.baseSha) {
        const refRead = await readRefArticleMarkdown(
          entry.repoRoot,
          written.baseSha,
          entry.subPath,
          cleanSlug,
          this.gitShowFn,
        );
        if (refRead) {
          rawMarkdown = refRead.text;
          format = refRead.format;
        }
      }
    }
    const parsed = rawMarkdown
      ? parseArticle(rawMarkdown)
      : {
          title: written.title,
          tags: input.tags ?? [],
          audience: input.audience ?? ('public' as Audience),
          status: input.status ?? ('published' as PublishStatus),
          body: input.body,
        };

    this.logger.info('saved draft article', {
      wiki,
      slug: cleanSlug,
      branch: written.branch,
      commitSha: written.commitSha,
      prNumber: written.prNumber,
    });

    return {
      branch: written.branch,
      scope: written.scope,
      ...(written.prNumber !== undefined ? { prNumber: written.prNumber } : {}),
      ...(written.prUrl ? { prUrl: written.prUrl } : {}),
      ...(written.commitSha ? { commitSha: written.commitSha } : {}),
      ...(written.baseSha ? { baseSha: written.baseSha } : {}),
      doc,
      rawMarkdown,
      body: parsed.body,
      title: parsed.title || written.title,
      tags: parsed.tags,
      audience: parsed.audience,
      status: parsed.status,
      format,
    };
  }

  async discardDraft(
    wiki: string,
    slug: string,
    selector: DraftSelector,
    actor?: ActorContext,
  ): Promise<DiscardResult> {
    const entry = await this.requireEntry(wiki);
    const forge = this.forgeFactory?.(entry, actor);
    const result = await this.discardDraftArticleFn(wiki, slug, {
      selector,
      actor: actor?.username,
      forge,
    });
    this.invalidateLinkGraphFn();
    this.invalidateTimestampCacheFn(entry.repoRoot);
    this.invalidateDraftList(wiki);
    this.logger.info('discarded draft article', {
      wiki,
      slug,
      branch: result.branch,
      action: result.action,
      prClosed: result.prClosed,
    });
    return result;
  }

  async publishDraft(
    wiki: string,
    slug: string,
    opts?: { selector?: DraftSelector; message?: string },
    actor?: ActorContext,
  ): Promise<PublishPageResult> {
    const entry = await this.requireEntry(wiki);
    const forge = this.forgeFactory?.(entry, actor);
    const result = await this.publishPageFn(wiki, slug, {
      selector: opts?.selector,
      message: opts?.message,
      actor: actor?.username,
      forge,
    });
    this.invalidateLinkGraphFn();
    this.invalidateTimestampCacheFn(entry.repoRoot);
    this.invalidateDraftList(wiki);
    this.logger.info('published page from draft', {
      wiki,
      slug,
      status: result.status,
      prNumber: result.prNumber,
      reconciled: result.reconciledLearningBranches.length,
    });
    return result;
  }

  private async requireEntry(wiki: string): Promise<WikiEntry> {
    const entry = await this.findWikiFn(wiki);
    if (!entry) throw new WikiNotFoundError(wiki);
    return entry;
  }
}

/** Default draft service singleton for SvelteKit API handlers. */
export const draftService = new DraftService();

// helpers ---------------------------------------------------------------------

const DRAFT_LIST_TTL_MS = 15_000;

function isStaticBuild(): boolean {
  return (
    process.env.DIFFWIKI_STATIC === '1' ||
    process.env.PUBLIC_DIFFWIKI_STATIC === '1' ||
    process.env.VITE_DIFFWIKI_STATIC === '1' ||
    import.meta.env?.PUBLIC_DIFFWIKI_STATIC === '1' ||
    import.meta.env?.VITE_DIFFWIKI_STATIC === '1'
  );
}

async function findDiskArticlePath(wikiRoot: string, slug: string): Promise<string | undefined> {
  const dir = slug ? path.join(wikiRoot, slug) : wikiRoot;
  for (const name of ['index.mdx', 'index.md', 'README.mdx', 'README.md']) {
    const candidate = path.join(dir, name);
    try {
      if ((await fs.stat(candidate)).isFile()) return candidate;
    } catch {
      /* continue */
    }
  }
  return undefined;
}

function normalizeRouteSlug(slug: string): string {
  const trimmed = slug.replace(/^\/+|\/+$/g, '');
  if (/^(?:index|readme)\.mdx?$/i.test(trimmed)) return '';
  return trimmed;
}

async function readRefArticleMarkdown(
  repoRoot: string,
  ref: string,
  subPath: string,
  slug: string,
  showFn: typeof gitShow = gitShow,
): Promise<{ text: string; format: 'md' | 'mdx' } | undefined> {
  const prefix = subPath === '.' ? '' : subPath;
  for (const name of ['index.mdx', 'index.md', 'README.mdx', 'README.md']) {
    const repoRel = [prefix, slug, name].filter(Boolean).join('/');
    const text = await showFn(repoRoot, ref, repoRel);
    if (text !== undefined) return { text, format: name.endsWith('.mdx') ? 'mdx' : 'md' };
  }
  return undefined;
}
