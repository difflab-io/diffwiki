import { searchService, type SearchInput, type SearchModesResponse, type SearchResponse } from './api/services';

// types -----------------------------------------------------------------------

export type RunSearchInput = SearchInput;
export type { SearchModesResponse, SearchResponse };

// api -------------------------------------------------------------------------

export function runSearch(data: RunSearchInput): Promise<SearchResponse> {
  return searchService.search(data);
}

export function getSearchModes(): Promise<SearchModesResponse> {
  return searchService.getModes();
}
