import { base } from '$app/paths';
import { clearGraphLayoutCache } from 'diffwiki-graph/client';
import { rankDocs, type SearchDoc } from 'diffwiki-search/bm25';
import type { SearchMode } from 'diffwiki-search';
import type {
  AppHealthResponse,
  Audience,
  DiscardResult,
  DraftListResult,
  DraftPageSnapshot,
  DraftSelector,
  LinkGraph,
  LocalGraph,
  PageData,
  PageMetaRecordsResult,
  PageRevisionSnapshot,
  PageRevisionSummary,
  PublishPageResult,
  PublishStatus,
  SaveDraftResponse,
  SearchResultItem,
  SiteConfig,
  WikiInfo,
  WikiTree,
} from './types';

// types -----------------------------------------------------------------------

export interface SearchArgs {
  q: string;
  w?: string;
  prefix?: string;
  engine?: string;
  type?: string;
}

export interface SearchResponse {
  q: string;
  results: SearchResultItem[];
  tookMs: number;
  engineError?: string;
  engine?: string;
}

export interface SearchModesResponse {
  modes: SearchMode[];
  default: { engine: string; type: string };
}

export interface WikisLoadResult {
  wikis: WikiInfo[];
  migrationRequired?: string;
}

export interface OpenWikiResponse {
  wiki: WikiInfo;
  created: boolean;
}

export interface DataFetchErrorPayload {
  error?: string;
  code?: string;
  expectedSha?: string;
  actualSha?: string;
  candidates?: Array<{ branch: string; prNumber?: number }>;
}

export class DataFetchError extends Error {
  constructor(
    public readonly status: number,
    rel: string,
    public readonly payload?: DataFetchErrorPayload,
  ) {
    super(payload?.error ?? `data fetch failed: ${rel} (${status})`);
    this.name = 'DataFetchError';
  }
}

// api -------------------------------------------------------------------------

export const IS_STATIC = import.meta.env.VITE_DIFFWIKI_STATIC === '1';

export function loadNavTree(fetchFn: typeof fetch = fetch): Promise<WikiTree[]> {
  return IS_STATIC ? readStaticJson<WikiTree[]>('nav-tree.json', fetchFn) : readApiJson('/api/nav-tree', fetchFn);
}

export async function loadWikis(fetchFn: typeof fetch = fetch): Promise<WikisLoadResult> {
  if (IS_STATIC) {
    const wikis = await readStaticJson<WikiInfo[]>('wikis.json', fetchFn);
    return { wikis };
  }
  const prefix = base ? base.replace(/\/+$/, '') : '';
  const res = await fetchFn(`${prefix}/api/wikis`);
  if (res.status === 409) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    return {
      wikis: [],
      migrationRequired: body.error ?? 'Legacy diffwiki layout detected — run `diffwiki migrate`.',
    };
  }
  if (!res.ok) throw new DataFetchError(res.status, '/api/wikis');
  const wikis = (await res.json()) as WikiInfo[];
  return { wikis };
}

export async function openWikiUrl(
  url: string,
  subPath?: string,
  fetchFn: typeof fetch = fetch,
): Promise<OpenWikiResponse> {
  const prefix = base ? base.replace(/\/+$/, '') : '';
  const res = await fetchFn(`${prefix}/api/wikis/open`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url, ...(subPath ? { subPath } : {}) }),
  });
  const payload = (await res.json().catch(() => ({}))) as { error?: string; code?: string } & Partial<OpenWikiResponse>;
  if (!res.ok) {
    throw new DataFetchError(res.status, '/api/wikis/open', payload);
  }
  return payload as OpenWikiResponse;
}

export async function refreshWikiRemote(slug: string, fetchFn: typeof fetch = fetch): Promise<WikiInfo> {
  const prefix = base ? base.replace(/\/+$/, '') : '';
  const res = await fetchFn(`${prefix}/api/wikis/${encodeURIComponent(slug)}/refresh`, { method: 'POST' });
  const payload = (await res.json().catch(() => ({}))) as { error?: string } & Partial<WikiInfo>;
  if (!res.ok) throw new DataFetchError(res.status, `/api/wikis/${slug}/refresh`, payload);
  return payload as WikiInfo;
}

export async function updateWikiTitle(
  slug: string,
  title: string,
  opts?: { syncConfig?: boolean },
  fetchFn: typeof fetch = fetch,
): Promise<WikiInfo> {
  const prefix = base ? base.replace(/\/+$/, '') : '';
  const res = await fetchFn(`${prefix}/api/wikis/${encodeURIComponent(slug)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title, ...(opts?.syncConfig !== undefined ? { syncConfig: opts.syncConfig } : {}) }),
  });
  const payload = (await res.json().catch(() => ({}))) as DataFetchErrorPayload & Partial<WikiInfo>;
  if (!res.ok) throw new DataFetchError(res.status, `/api/wikis/${slug}`, payload);
  invalidateGraphCache();
  return payload as WikiInfo;
}

export function loadLocalGraph(focus: string, fetchFn: typeof fetch = fetch): Promise<LocalGraph> {
  const clean = focus.replace(/^\/+/, '');
  const slash = clean.indexOf('/');
  const wiki = slash === -1 ? clean : clean.slice(0, slash);
  const slug = slash === -1 ? '' : clean.slice(slash + 1);
  const encodedWiki = encodeURIComponent(wiki);
  const encodedSlug = slug ? `/${slug.split('/').map(encodeURIComponent).join('/')}` : '';
  return readApiJson<LocalGraph>(`/api/doc/${encodedWiki}${encodedSlug}/graph`, fetchFn);
}

export function loadGraph(fetchFn: typeof fetch = fetch): Promise<LinkGraph> {
  if (typeof window === 'undefined' || fetchFn !== fetch) {
    return IS_STATIC ? readStaticJson<LinkGraph>('graph.json', fetchFn) : readApiJson('/api/graph', fetchFn);
  }
  if (!cachedGraphPromise) {
    cachedGraphPromise = (
      IS_STATIC ? readStaticJson<LinkGraph>('graph.json', fetchFn) : readApiJson<LinkGraph>('/api/graph', fetchFn)
    ).catch((err: unknown) => {
      cachedGraphPromise = undefined;
      throw err;
    });
  }
  return cachedGraphPromise;
}

export function invalidateGraphCache(): void {
  cachedGraphPromise = undefined;
  clearGraphLayoutCache();
}

export function loadSite(fetchFn: typeof fetch = fetch): Promise<SiteConfig> {
  return IS_STATIC ? readStaticJson<SiteConfig>('site.json', fetchFn) : readApiJson('/api/site', fetchFn);
}

export function loadHealth(fetchFn: typeof fetch = fetch): Promise<AppHealthResponse | null> {
  if (IS_STATIC) return Promise.resolve(null);
  return readApiJson<AppHealthResponse>('/api/health', fetchFn).catch(() => null);
}

export function loadPage(wiki: string, slug: string, fetchFn: typeof fetch = fetch): Promise<PageData | null> {
  if (!IS_STATIC) {
    const cleanSlug = slug.replace(/^\/+/, '');
    const encodedWiki = encodeURIComponent(wiki);
    const encodedSlug = cleanSlug ? `/${cleanSlug.split('/').map(encodeURIComponent).join('/')}` : '';
    return readApiJson<PageData>(`/api/doc/${encodedWiki}${encodedSlug}`, fetchFn).catch((err: unknown) => {
      if (err instanceof DataFetchError && err.status === 404) return null;
      throw err;
    });
  }
  const rel = slug ? `doc/${wiki}/${slug}.json` : `doc/${wiki}/index.json`;
  return readStaticJson<PageData | null>(rel, fetchFn).catch((err: unknown) => {
    if (err instanceof DataFetchError && err.status === 404) return null;
    throw err;
  });
}

export function loadPageMeta(
  wiki: string,
  slug: string,
  opts?: { rev?: string | null; selector?: DraftSelector },
  fetchFn: typeof fetch = fetch,
): Promise<PageMetaRecordsResult> {
  if (IS_STATIC) return Promise.resolve({ records: [] });
  const cleanSlug = slug.replace(/^\/+/, '');
  const encodedWiki = encodeURIComponent(wiki);
  const encodedSlug = cleanSlug ? `/${cleanSlug.split('/').map(encodeURIComponent).join('/')}` : '';
  const params = new URLSearchParams();
  if (opts?.rev) {
    params.set('rev', opts.rev);
  } else if (opts?.selector) {
    if (opts.selector.scope === 'personal') params.set('draft', 'personal');
    else if (opts.selector.scope === 'learning') params.set('draft', `learning:${opts.selector.topic}`);
    else if (opts.selector.scope === 'pr') params.set('pr', String(opts.selector.prNumber));
    else if (opts.selector.scope === 'branch') params.set('branch', opts.selector.branch);
  }
  const qs = params.toString();
  const path = `/api/doc/${encodedWiki}${encodedSlug}/meta${qs ? `?${qs}` : ''}`;
  return readApiJson<PageMetaRecordsResult>(path, fetchFn).catch((err: unknown) => {
    if (err instanceof DataFetchError && (err.status === 404 || err.status === 403)) return { records: [] };
    throw err;
  });
}

export function loadPageHistory(
  wiki: string,
  slug: string,
  limit = 50,
  fetchFn: typeof fetch = fetch,
): Promise<PageRevisionSummary[]> {
  if (IS_STATIC) return Promise.resolve([]);
  const cleanSlug = slug.replace(/^\/+/, '');
  const encodedWiki = encodeURIComponent(wiki);
  const encodedSlug = cleanSlug ? `/${cleanSlug.split('/').map(encodeURIComponent).join('/')}` : '';
  return readApiJson<{ revisions: PageRevisionSummary[] }>(
    `/api/doc/${encodedWiki}${encodedSlug}/history?limit=${limit}`,
    fetchFn,
  ).then((res) => res.revisions);
}

export function loadPageRevision(
  wiki: string,
  slug: string,
  sha: string,
  fetchFn: typeof fetch = fetch,
): Promise<PageRevisionSnapshot | null> {
  if (IS_STATIC) return Promise.resolve(null);
  const cleanSlug = slug.replace(/^\/+/, '');
  const encodedWiki = encodeURIComponent(wiki);
  const encodedSlug = cleanSlug ? `/${cleanSlug.split('/').map(encodeURIComponent).join('/')}` : '';
  return readApiJson<PageRevisionSnapshot>(
    `/api/doc/${encodedWiki}${encodedSlug}/revisions/${encodeURIComponent(sha)}`,
    fetchFn,
  ).catch((err: unknown) => {
    if (err instanceof DataFetchError && err.status === 404) return null;
    throw err;
  });
}

export function loadDrafts(
  wiki: string,
  opts?: { scope?: 'all' | 'personal' | 'learning'; topic?: string; fetch?: boolean },
  fetchFn: typeof fetch = fetch,
): Promise<DraftListResult | null> {
  if (IS_STATIC) return Promise.resolve(null);
  const params = new URLSearchParams();
  if (opts?.scope) params.set('scope', opts.scope);
  if (opts?.topic) params.set('topic', opts.topic);
  if (opts?.fetch) params.set('fetch', '1');
  const qs = params.toString();
  return readApiJson<DraftListResult>(`/api/drafts/${encodeURIComponent(wiki)}${qs ? `?${qs}` : ''}`, fetchFn).catch(
    (err: unknown) => {
      if (err instanceof DataFetchError && (err.status === 403 || err.status === 404)) return null;
      throw err;
    },
  );
}

export function loadDraftPage(
  wiki: string,
  slug: string,
  selector: DraftSelector,
  fetchFn: typeof fetch = fetch,
): Promise<DraftPageSnapshot | null> {
  if (IS_STATIC) return Promise.resolve(null);
  const encodedWiki = encodeURIComponent(wiki);
  const encodedSlug = encodeDraftSlug(slug);
  const qs = selectorToQuery(selector);
  return readApiJson<DraftPageSnapshot>(`/api/drafts/${encodedWiki}/${encodedSlug}?${qs}`, fetchFn).catch(
    (err: unknown) => {
      if (err instanceof DataFetchError && err.status === 404) return null;
      throw err;
    },
  );
}

export async function saveDraftPage(
  wiki: string,
  slug: string,
  input: {
    title?: string;
    body: string;
    tags?: string[];
    audience?: Audience;
    status?: PublishStatus;
    selector?: DraftSelector;
    baseSha?: string;
    message?: string;
  },
  fetchFn: typeof fetch = fetch,
): Promise<SaveDraftResponse> {
  const prefix = base ? base.replace(/\/+$/, '') : '';
  const encodedWiki = encodeURIComponent(wiki);
  const encodedSlug = encodeDraftSlug(slug);
  const res = await fetchFn(`${prefix}/api/drafts/${encodedWiki}/${encodedSlug}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  const payload = (await res.json().catch(() => ({}))) as DataFetchErrorPayload & Partial<SaveDraftResponse>;
  if (!res.ok) throw new DataFetchError(res.status, `/api/drafts/${wiki}/${slug || 'index.md'}`, payload);
  invalidateGraphCache();
  return payload as SaveDraftResponse;
}

export async function discardDraftPage(
  wiki: string,
  slug: string,
  selector: DraftSelector,
  fetchFn: typeof fetch = fetch,
): Promise<DiscardResult> {
  const prefix = base ? base.replace(/\/+$/, '') : '';
  const encodedWiki = encodeURIComponent(wiki);
  const encodedSlug = encodeDraftSlug(slug);
  const qs = selectorToQuery(selector);
  const res = await fetchFn(`${prefix}/api/drafts/${encodedWiki}/${encodedSlug}?${qs}`, {
    method: 'DELETE',
  });
  const payload = (await res.json().catch(() => ({}))) as DataFetchErrorPayload & Partial<DiscardResult>;
  if (!res.ok) throw new DataFetchError(res.status, `/api/drafts/${wiki}/${slug || 'index.md'}`, payload);
  invalidateGraphCache();
  return payload as DiscardResult;
}

export async function publishDraftPage(
  wiki: string,
  slug: string,
  input?: { selector?: DraftSelector; message?: string },
  fetchFn: typeof fetch = fetch,
): Promise<PublishPageResult> {
  const prefix = base ? base.replace(/\/+$/, '') : '';
  const encodedWiki = encodeURIComponent(wiki);
  const encodedSlug = encodeDraftSlug(slug);
  const res = await fetchFn(`${prefix}/api/drafts/${encodedWiki}/${encodedSlug}/publish`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input ?? {}),
  });
  const payload = (await res.json().catch(() => ({}))) as DataFetchErrorPayload & Partial<PublishPageResult>;
  if (!res.ok) throw new DataFetchError(res.status, `/api/drafts/${wiki}/${slug || 'index.md'}/publish`, payload);
  invalidateGraphCache();
  return payload as PublishPageResult;
}

export async function loadSearch(args: SearchArgs, fetchFn: typeof fetch = fetch): Promise<SearchResponse> {
  if (!IS_STATIC) {
    const params = new URLSearchParams();
    params.set('q', args.q);
    if (args.w) params.set('w', args.w);
    if (args.prefix) params.set('prefix', args.prefix);
    if (args.engine) params.set('engine', args.engine);
    if (args.type) params.set('type', args.type);
    return readApiJson<SearchResponse>(`/api/search?${params.toString()}`, fetchFn);
  }
  const q = args.q.trim();
  if (!q) return { q: args.q, results: [], tookMs: 0 };
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  let docs = await loadStaticIndex(fetchFn);
  if (args.w) docs = docs.filter((d) => d.wiki === args.w);
  const normPrefix = args.prefix
    ?.trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  if (normPrefix) {
    docs = docs.filter((d) => d.slug === normPrefix || d.slug.startsWith(`${normPrefix}/`));
  }
  const results = rankDocs(q, docs).map((d) => ({ wiki: d.wiki, slug: d.slug, title: d.title, score: d.score }));
  const tookMs = Math.round((typeof performance !== 'undefined' ? performance.now() : 0) - t0);
  return { q: args.q, results, tookMs };
}

export function loadSearchModes(fetchFn: typeof fetch = fetch): Promise<SearchModesResponse> {
  return IS_STATIC
    ? Promise.resolve({ modes: [], default: { engine: 'native', type: 'basic' } })
    : readApiJson<SearchModesResponse>('/api/search-modes', fetchFn);
}

// helpers ---------------------------------------------------------------------

let staticIndex: Promise<SearchDoc[]> | undefined;
let cachedGraphPromise: Promise<LinkGraph> | undefined;

function encodeDraftSlug(slug: string): string {
  const cleanSlug = slug.replace(/^\/+|\/+$/g, '');
  if (!cleanSlug) return 'index.md';
  return cleanSlug.split('/').map(encodeURIComponent).join('/');
}

function selectorToQuery(selector: DraftSelector): string {
  const params = new URLSearchParams();
  params.set('scope', selector.scope);
  if (selector.scope === 'learning') params.set('topic', selector.topic);
  if (selector.scope === 'pr') params.set('pr', String(selector.prNumber));
  if (selector.scope === 'branch') params.set('branch', selector.branch);
  return params.toString();
}

function basePrefix(): string {
  return base ? `${base.replace(/\/+$/, '')}/` : '/';
}

async function readStaticJson<T>(rel: string, fetchFn: typeof fetch): Promise<T> {
  const res = await fetchFn(`${basePrefix()}_data/${rel}`);
  if (!res.ok) throw new DataFetchError(res.status, rel);
  return (await res.json()) as T;
}

async function readApiJson<T>(apiPath: string, fetchFn: typeof fetch): Promise<T> {
  const prefix = base ? base.replace(/\/+$/, '') : '';
  const res = await fetchFn(`${prefix}${apiPath}`);
  if (!res.ok) throw new DataFetchError(res.status, apiPath);
  return (await res.json()) as T;
}

function loadStaticIndex(fetchFn: typeof fetch): Promise<SearchDoc[]> {
  if (typeof window === 'undefined') {
    return fetchFn(`${basePrefix()}search-index.json`)
      .then((r) => (r.ok ? (r.json() as Promise<SearchDoc[]>) : []))
      .catch(() => []);
  }
  return (staticIndex ??= fetchFn(`${basePrefix()}search-index.json`)
    .then((r) => (r.ok ? (r.json() as Promise<SearchDoc[]>) : []))
    .catch(() => []));
}
