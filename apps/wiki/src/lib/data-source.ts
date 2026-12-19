import { base } from '$app/paths';
import { rankDocs, type SearchDoc } from 'diffwiki-core/bm25';
import type { SearchMode } from 'diffwiki-core';
import type {
  AppHealthResponse,
  CollectionInfo,
  CollectionTree,
  LinkGraph,
  PageData,
  SearchResultItem,
  SiteConfig,
} from './types';

// types -----------------------------------------------------------------------

export interface SearchArgs {
  q: string;
  c?: string;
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

class DataFetchError extends Error {
  constructor(
    public readonly status: number,
    rel: string,
  ) {
    super(`data fetch failed: ${rel} (${status})`);
    this.name = 'DataFetchError';
  }
}

// api -------------------------------------------------------------------------

export const IS_STATIC = import.meta.env.VITE_DIFFWIKI_STATIC === '1';

export function loadNavTree(fetchFn: typeof fetch = fetch): Promise<CollectionTree[]> {
  return IS_STATIC ? readStaticJson<CollectionTree[]>('nav-tree.json', fetchFn) : readApiJson('/api/nav-tree', fetchFn);
}

export function loadCollections(fetchFn: typeof fetch = fetch): Promise<CollectionInfo[]> {
  return IS_STATIC
    ? readStaticJson<CollectionInfo[]>('collections.json', fetchFn)
    : readApiJson('/api/collections', fetchFn);
}

export function loadGraph(fetchFn: typeof fetch = fetch): Promise<LinkGraph> {
  return IS_STATIC ? readStaticJson<LinkGraph>('graph.json', fetchFn) : readApiJson('/api/graph', fetchFn);
}

export function loadSite(fetchFn: typeof fetch = fetch): Promise<SiteConfig> {
  return IS_STATIC ? readStaticJson<SiteConfig>('site.json', fetchFn) : readApiJson('/api/site', fetchFn);
}

export function loadHealth(fetchFn: typeof fetch = fetch): Promise<AppHealthResponse | null> {
  if (IS_STATIC) return Promise.resolve(null);
  return readApiJson<AppHealthResponse>('/api/health', fetchFn).catch(() => null);
}

export function loadPage(coll: string, slug: string, fetchFn: typeof fetch = fetch): Promise<PageData | null> {
  if (!IS_STATIC) {
    const cleanSlug = slug.replace(/^\/+/, '');
    const encodedColl = encodeURIComponent(coll);
    const encodedSlug = cleanSlug ? `/${cleanSlug.split('/').map(encodeURIComponent).join('/')}` : '';
    return readApiJson<PageData>(`/api/doc/${encodedColl}${encodedSlug}`, fetchFn).catch((err: unknown) => {
      if (err instanceof DataFetchError && err.status === 404) return null;
      throw err;
    });
  }
  const rel = slug ? `doc/${coll}/${slug}.json` : `doc/${coll}/index.json`;
  return readStaticJson<PageData | null>(rel, fetchFn).catch((err: unknown) => {
    if (err instanceof DataFetchError && err.status === 404) return null;
    throw err;
  });
}

export async function loadSearch(args: SearchArgs, fetchFn: typeof fetch = fetch): Promise<SearchResponse> {
  if (!IS_STATIC) {
    const params = new URLSearchParams();
    params.set('q', args.q);
    if (args.c) params.set('c', args.c);
    if (args.engine) params.set('engine', args.engine);
    if (args.type) params.set('type', args.type);
    return readApiJson<SearchResponse>(`/api/search?${params.toString()}`, fetchFn);
  }
  const q = args.q.trim();
  if (!q) return { q: args.q, results: [], tookMs: 0 };
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  let docs = await loadStaticIndex(fetchFn);
  if (args.c) docs = docs.filter((d) => d.collection === args.c);
  const results = rankDocs(q, docs).map((d) => ({ coll: d.collection, slug: d.slug, title: d.title, score: d.score }));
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
