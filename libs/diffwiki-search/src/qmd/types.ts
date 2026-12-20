/**
 * Internal types for the qmd search backend.
 *
 * @module
 */

import type { SearchExpansion, WikiTarget } from '../types';

// types -----------------------------------------------------------------------

export type { SearchExpansion, WikiTarget };

export interface QmdRow {
  file?: string;
  displayPath?: string;
  title?: string;
  bestChunk?: string;
  score?: number;
  docid?: string;
  line?: number;
}

export interface QmdHit {
  wiki: string;
  relPath: string;
  title: string;
  snippet?: string;
  score?: number;
  docid?: string;
  rawChunk?: string;
  cleanedChunk?: string;
  line?: number;
  snippetFromBody?: boolean;
}

export type StatMtimeFn = (filePath: string) => Promise<number>;

export interface QmdStatusInfo {
  docsIndexed: number;
  embeddingsPending: number;
}

export type FetchFn = (
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
  json(): Promise<unknown>;
}>;

export interface DetachedChild {
  unref(): void;
}

export type SpawnFn = (
  command: string,
  args: readonly string[],
  options: { env?: NodeJS.ProcessEnv; detached?: boolean; stdio?: 'ignore' },
) => DetachedChild;

export interface EnsureDaemonOptions {
  fetchFn?: FetchFn;
  spawnFn?: SpawnFn;
  qmdCommand?: readonly string[];
  maxPolls?: number;
  pollIntervalMs?: number;
  probeTimeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface McpSearchArgs {
  term: string;
  type: string;
  collection?: string;
  limit: number;
  minScore?: number;
  expansions?: SearchExpansion[];
}

export interface RunQmdOptions {
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}
