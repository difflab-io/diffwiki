// api -------------------------------------------------------------------------

export {
  createHealthService,
  healthService,
  type AppHealthResponse,
  type HealthService,
  type HealthServiceDeps,
} from './health';
export {
  createSearchService,
  searchService,
  type SearchInput,
  type SearchModesResponse,
  type SearchResponse,
  type SearchService,
  type SearchServiceDeps,
} from './search';
export {
  createWikiService,
  wikiService,
  type OpenRemoteWikiResult,
  type OpenWikiHttpError,
  type WikiService,
  type WikiServiceDeps,
} from './wiki';
