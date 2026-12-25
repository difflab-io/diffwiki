import type { WikiInfo, WikiTree } from 'diffwiki-core';
import { wikiService, type OpenRemoteWikiResult, type OpenWikiHttpError } from './api/services';

// types -----------------------------------------------------------------------

export type { OpenRemoteWikiResult, OpenWikiHttpError };
export type RemoteAutoCloneGuard = (url: string) => Promise<boolean> | boolean;

// api -------------------------------------------------------------------------

let remoteAutoCloneGuard: RemoteAutoCloneGuard | undefined;

/** Configure an optional host-provided guard controlling remote Git URL auto-cloning. */
export function configureRemoteAutoCloneGuard(guard: RemoteAutoCloneGuard | undefined): void {
  remoteAutoCloneGuard = guard;
}

/** Check whether auto-cloning `url` from a browser route is permitted. */
export async function isRemoteAutoCloneAllowed(url: string): Promise<boolean> {
  if (process.env.DIFFWIKI_DISABLE_AUTO_CLONE === '1') return false;
  if (!remoteAutoCloneGuard) return true;
  return Boolean(await remoteAutoCloneGuard(url));
}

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
