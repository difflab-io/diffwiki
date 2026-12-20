/**
 * Typed qmd CLI operations isolated from raw argv construction.
 *
 * @module
 */

import { INDEX, runQmd, runQmdJson } from './qmd';
import type { QmdRow, RunQmdOptions, SearchExpansion } from './types';

// api -------------------------------------------------------------------------

export function searchSubcommand(type: string | undefined): string {
  switch (type) {
    case 'semantic':
      return 'vsearch';
    case 'hybrid':
      return 'query';
    case 'keyword':
    default:
      return 'search';
  }
}

export function collectionRemove(name: string, opts?: RunQmdOptions): Promise<string> {
  return runQmd(['collection', 'remove', name, '--index', INDEX], opts);
}

export function collectionAdd(dirPath: string, name: string, opts?: RunQmdOptions): Promise<string> {
  return runQmd(['collection', 'add', dirPath, '--name', name, '--index', INDEX], opts);
}

export function contextAdd(uri: string, text: string, opts?: RunQmdOptions): Promise<string> {
  return runQmd(['context', 'add', uri, text, '--index', INDEX], opts);
}

export function update(opts?: RunQmdOptions, collection?: string): Promise<string> {
  const args = ['update', '--index', INDEX];
  if (collection && collection.length > 0) args.push('-c', collection);
  return runQmd(args, opts);
}

export function statusRaw(opts?: RunQmdOptions): Promise<string> {
  return runQmd(['status', '--index', INDEX], opts);
}

export function embed(opts?: RunQmdOptions): Promise<string> {
  return runQmd(['embed', '--index', INDEX], opts);
}

export function searchJson(
  type: string,
  params: { term: string; limit: number; collection?: string },
  opts?: RunQmdOptions,
): Promise<QmdRow[]> {
  const args = [searchSubcommand(type), '--index', INDEX, '--format', 'json', '-n', String(params.limit)];
  if (params.collection && params.collection.length > 0) {
    args.push('-c', params.collection);
  }
  args.push('--', params.term);
  return runQmdJson<QmdRow[]>(args, opts);
}

export function searchStructuredJson(
  expansions: readonly SearchExpansion[],
  params: { limit: number; collection?: string; intent?: string },
  opts?: RunQmdOptions,
): Promise<QmdRow[]> {
  const lines = expansions.map((e) => `${e.type}: ${e.query}`);
  if (params.intent && params.intent.length > 0) {
    lines.unshift(`intent: ${params.intent}`);
  }
  const args = ['query', '--index', INDEX, '--format', 'json', '-n', String(params.limit)];
  if (params.collection && params.collection.length > 0) {
    args.push('-c', params.collection);
  }
  args.push('--', lines.join('\n'));
  return runQmdJson<QmdRow[]>(args, opts);
}
