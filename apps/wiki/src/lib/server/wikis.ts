import type { WikiInfo, WikiTree } from 'diffwiki-core';
import { wikiService, type OpenRemoteWikiResult, type OpenWikiHttpError } from './api/services';

// types -----------------------------------------------------------------------

export type { OpenRemoteWikiResult, OpenWikiHttpError };

// api -------------------------------------------------------------------------

export function getWikis(): Promise<WikiInfo[]> {
  return wikiService.listWikis();
}

export function getNavTree(): Promise<WikiTree[]> {
  return wikiService.getNavTree();
}

export function classifyOpenWikiError(err: unknown): OpenWikiHttpError {
  return wikiService.classifyOpenWikiError(err);
}

export function openRemoteWiki(url: string, subPath?: string): Promise<OpenRemoteWikiResult> {
  return wikiService.openRemoteWiki(url, subPath);
}

export function refreshSingleWiki(slug: string): Promise<WikiInfo> {
  return wikiService.refreshWiki(slug);
}
