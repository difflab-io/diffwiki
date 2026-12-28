import type { DraftListResult, DraftSelector, PageRevisionSnapshot, PageRevisionSummary } from '$lib/types';

// types -----------------------------------------------------------------------

export type DraftLensValue = 'published' | DraftSelector;
export type SidebarWidget = 'history';

export interface PageWorkspaceActions {
  selectLens: (lens: DraftLensValue) => void | Promise<void>;
  selectRevision: (sha: string) => void | Promise<void>;
  clearRevision: () => void | Promise<void>;
  toggleMeta: (open?: boolean) => void | Promise<void>;
  startEditing: () => void | Promise<void>;
  handleDiscard: () => void | Promise<void>;
  handlePublish: () => void | Promise<void>;
}

export interface PageWorkspaceDoc {
  wiki: string;
  slug: string;
}

// api -------------------------------------------------------------------------

/** Reactive state shared between ArticleView, TopNav, Breadcrumbs, and RightSidebar. */
class PageWorkspace {
  doc = $state<PageWorkspaceDoc | null>(null);
  writable = $state(false);
  drafts = $state<DraftListResult | null>(null);
  activeLens = $state<DraftLensValue>('published');
  activeRev = $state<string | null>(null);
  metaOpen = $state(false);
  revisionSnapshot = $state<PageRevisionSnapshot | null>(null);
  revisions = $state<PageRevisionSummary[]>([]);
  loadingHistory = $state(false);
  historyError = $state<string | null>(null);
  editing = $state(false);
  saving = $state(false);
  discarding = $state(false);
  publishing = $state(false);
  rightSidebarOpen = $state(false);
  activeWidget = $state<SidebarWidget>('history');
  actions = $state<PageWorkspaceActions | null>(null);

  get wiki(): string | null {
    return this.doc?.wiki ?? null;
  }

  get slug(): string | null {
    return this.doc?.slug ?? null;
  }

  register(doc: PageWorkspaceDoc, actions: PageWorkspaceActions): void {
    const changed = this.doc?.wiki !== doc.wiki || this.doc?.slug !== doc.slug;
    this.doc = doc;
    this.actions = actions;
    if (changed) {
      this.revisions = [];
      this.historyError = null;
      this.revisionSnapshot = null;
      this.metaOpen = false;
      this.rightSidebarOpen = false;
    }
  }

  clear(): void {
    this.doc = null;
    this.actions = null;
    this.writable = false;
    this.drafts = null;
    this.activeLens = 'published';
    this.activeRev = null;
    this.metaOpen = false;
    this.revisionSnapshot = null;
    this.revisions = [];
    this.loadingHistory = false;
    this.historyError = null;
    this.editing = false;
    this.saving = false;
    this.discarding = false;
    this.publishing = false;
    this.rightSidebarOpen = false;
  }

  selectLens = (lens: DraftLensValue): void => void this.actions?.selectLens(lens);
  selectRevision = (sha: string): void => void this.actions?.selectRevision(sha);
  clearRevision = (): void => void this.actions?.clearRevision();
  toggleMeta = (open?: boolean): void => void this.actions?.toggleMeta(open);
  startEditing = (): void => void this.actions?.startEditing();
  handleDiscard = (): void => void this.actions?.handleDiscard();
  handlePublish = (): void => void this.actions?.handlePublish();

  toggleWidget = (widget: SidebarWidget): void => {
    if (this.rightSidebarOpen && this.activeWidget === widget) {
      this.rightSidebarOpen = false;
      return;
    }
    this.activeWidget = widget;
    this.rightSidebarOpen = true;
  };

  closeRightSidebar = (): void => {
    this.rightSidebarOpen = false;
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

/** Check whether `?meta` is enabled in URL search params. */
export function isMetaParamOpen(params: URLSearchParams): boolean {
  const value = params.get('meta');
  return value !== null && value !== '0' && value !== 'false';
}

/** Return `pathname?search` with the lens applied (clearing `rev` and `meta`). */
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

/** Return `pathname?search` with `rev` set (clearing draft params) or cleared when null; preserves `meta`. */
export function hrefWithRev(url: URL, sha: string | null): string {
  const params = new URLSearchParams(url.searchParams);
  if (sha) {
    clearLensParams(params);
    params.set('rev', sha);
  } else {
    params.delete('rev');
  }
  return withSearch(url, params);
}

/** Return `pathname?search` with `meta=1` set or cleared, preserving `rev`. */
export function hrefWithMeta(url: URL, open: boolean): string {
  const params = new URLSearchParams(url.searchParams);
  if (open) {
    clearLensParams(params);
    params.set('meta', '1');
  } else {
    params.delete('meta');
  }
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
