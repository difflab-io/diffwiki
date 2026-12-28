import type { DraftListResult, DraftSelector, LocalGraph, PageRevisionSnapshot, PageRevisionSummary } from '$lib/types';

// types -----------------------------------------------------------------------

export type DraftLensValue = 'published' | DraftSelector;
export type RightTab = 'context' | 'history';

export interface TocEntry {
  value: string;
  label: string;
  depth: number;
}

export interface PageWorkspaceActions {
  selectLens: (lens: DraftLensValue) => void | Promise<void>;
  selectRevision: (sha: string) => void | Promise<void>;
  clearRevision: () => void | Promise<void>;
  selectMeta: (metaId: string | null) => void | Promise<void>;
  startEditing: () => void | Promise<void>;
  handleDiscard: () => void | Promise<void>;
  handlePublish: () => void | Promise<void>;
}

export interface PageWorkspaceDoc {
  wiki: string;
  slug: string;
}

// api -------------------------------------------------------------------------

/** Reactive state shared between ArticleView, TopNav, and RightSidebar. */
class PageWorkspace {
  doc = $state<PageWorkspaceDoc | null>(null);
  writable = $state(false);
  drafts = $state<DraftListResult | null>(null);
  activeLens = $state<DraftLensValue>('published');
  activeRev = $state<string | null>(null);
  activeMeta = $state<string | null>(null);
  revisionSnapshot = $state<PageRevisionSnapshot | null>(null);
  revisions = $state<PageRevisionSummary[]>([]);
  loadingHistory = $state(false);
  historyError = $state<string | null>(null);
  editing = $state(false);
  saving = $state(false);
  discarding = $state(false);
  publishing = $state(false);
  rightSidebarOpen = $state(true);
  rightTab = $state<RightTab>('context');
  graph = $state<LocalGraph | null>(null);
  tocItems = $state<TocEntry[]>([]);
  actions = $state<PageWorkspaceActions | null>(null);

  get wiki(): string | null {
    return this.doc?.wiki ?? null;
  }

  get slug(): string | null {
    return this.doc?.slug ?? null;
  }

  get hasRightContent(): boolean {
    return this.doc !== null || this.graph !== null || this.tocItems.length > 0;
  }

  register(doc: PageWorkspaceDoc, actions: PageWorkspaceActions): void {
    const changed = this.doc?.wiki !== doc.wiki || this.doc?.slug !== doc.slug;
    this.doc = doc;
    this.actions = actions;
    if (changed) {
      this.revisions = [];
      this.historyError = null;
      this.revisionSnapshot = null;
      this.activeMeta = null;
    }
  }

  clear(): void {
    this.doc = null;
    this.actions = null;
    this.writable = false;
    this.drafts = null;
    this.activeLens = 'published';
    this.activeRev = null;
    this.activeMeta = null;
    this.revisionSnapshot = null;
    this.revisions = [];
    this.loadingHistory = false;
    this.historyError = null;
    this.editing = false;
    this.saving = false;
    this.discarding = false;
    this.publishing = false;
    this.rightTab = 'context';
    this.graph = null;
    this.tocItems = [];
  }

  selectLens = (lens: DraftLensValue): void => void this.actions?.selectLens(lens);
  selectRevision = (sha: string): void => void this.actions?.selectRevision(sha);
  clearRevision = (): void => void this.actions?.clearRevision();
  selectMeta = (metaId: string | null): void => void this.actions?.selectMeta(metaId);
  startEditing = (): void => void this.actions?.startEditing();
  handleDiscard = (): void => void this.actions?.handleDiscard();
  handlePublish = (): void => void this.actions?.handlePublish();

  toggleHistory = (): void => {
    if (this.rightSidebarOpen && this.rightTab === 'history') {
      this.rightTab = 'context';
      return;
    }
    this.rightTab = 'history';
    this.rightSidebarOpen = true;
  };

  toggleRightSidebar = (): void => {
    this.rightSidebarOpen = !this.rightSidebarOpen;
  };
}

export const workspace = new PageWorkspace();

export function lensKey(lens: DraftLensValue): string {
  if (lens === 'published') return 'published';
  if (lens.scope === 'personal') return 'personal';
  if (lens.scope === 'learning') return `learning:${lens.topic}`;
  if (lens.scope === 'pr') return `pr:${lens.prNumber}`;
  return `branch:${lens.branch}`;
}

export function lensFromKey(key: string): DraftLensValue {
  if (key === 'personal') return { scope: 'personal' };
  if (key.startsWith('learning:')) return { scope: 'learning', topic: key.slice('learning:'.length) };
  if (key.startsWith('pr:')) {
    const n = Number(key.slice(3));
    return Number.isFinite(n) && n > 0 ? { scope: 'pr', prNumber: n } : 'published';
  }
  if (key.startsWith('branch:')) return { scope: 'branch', branch: key.slice('branch:'.length) };
  return 'published';
}

/** Parse draft lens from URL search params (`draft`, `pr`, `branch`). */
export function lensFromParams(params: URLSearchParams): DraftLensValue {
  const pr = params.get('pr');
  if (pr) return lensFromKey(`pr:${pr}`);
  const branch = params.get('branch');
  if (branch) return { scope: 'branch', branch };
  const draft = params.get('draft');
  if (draft) return lensFromKey(draft);
  return 'published';
}

/** Return `pathname?search` with the lens applied (rev cleared). */
export function hrefWithLens(url: URL, lens: DraftLensValue): string {
  const params = new URLSearchParams(url.searchParams);
  clearLensParams(params);
  params.delete('rev');
  params.delete('meta');
  if (lens !== 'published') {
    if (lens.scope === 'pr') params.set('pr', String(lens.prNumber));
    else if (lens.scope === 'branch') params.set('branch', lens.branch);
    else params.set('draft', lensKey(lens));
  }
  return withSearch(url, params);
}

/** Return `pathname?search` with `rev` set (clearing draft params) or cleared when null; always clears `meta`. */
export function hrefWithRev(url: URL, sha: string | null): string {
  const params = new URLSearchParams(url.searchParams);
  params.delete('meta');
  if (sha) {
    clearLensParams(params);
    params.set('rev', sha);
  } else {
    params.delete('rev');
  }
  return withSearch(url, params);
}

/** Return `pathname?search` with `meta` set or cleared, preserving `rev`. */
export function hrefWithMeta(url: URL, metaId: string | null): string {
  const params = new URLSearchParams(url.searchParams);
  if (metaId) params.set('meta', metaId);
  else params.delete('meta');
  return withSearch(url, params);
}

// helpers ---------------------------------------------------------------------

function withSearch(url: URL, params: URLSearchParams): string {
  const qs = params.toString();
  return `${url.pathname}${qs ? `?${qs}` : ''}${url.hash}`;
}

function clearLensParams(params: URLSearchParams): void {
  params.delete('draft');
  params.delete('pr');
  params.delete('branch');
}
