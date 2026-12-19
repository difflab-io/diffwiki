/**
 * Host-side plugin invocation and search-provider loading.
 *
 * @module
 */

import { spawn } from 'node:child_process';
import path, { basename } from 'node:path';
import { getLogger } from '../logger';
import {
  NATIVE_ENGINE,
  type PluginCapabilities,
  type PluginHealth,
  type PluginReadiness,
  type QueryHit,
  type SearchMode,
  type SearchProvider,
  type WikiEntry,
} from '../types';
import { findEnabledPlugin, listEnabledPlugins } from './registry';

// types -----------------------------------------------------------------------

interface WireLog {
  log?: { level?: unknown; message?: unknown };
}

export interface InvokeOptions {
  timeoutMs?: number;
  name?: string;
}

interface WireResponse {
  ok: boolean;
  result?: unknown;
  error?: { message?: string };
}

interface WireWiki {
  slug: string;
  path: string;
}

interface WireHit {
  wiki: string;
  relPath: string;
  title: string;
  snippet?: string;
  score?: number;
  docid?: string;
  tags?: string[];
  rawChunk?: string;
  cleanedChunk?: string;
  line?: number;
  snippetFromBody?: boolean;
}

// api -------------------------------------------------------------------------

export const DEFAULT_TIMEOUT_MS = 30_000;
export const SEARCH_TIMEOUT_MS = 120_000;
export const LONG_TIMEOUT_MS = 1_800_000;

export async function invokePlugin<T = unknown>(
  command: string[],
  op: string,
  params: Record<string, unknown>,
  opts?: InvokeOptions,
): Promise<T> {
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const scope = opts?.name ?? basename(command[1] ?? command[0] ?? 'plugin');

  return new Promise<T>((resolve, reject) => {
    const child = spawn(command[0], command.slice(1), {
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let stderrLine = '';
    let settled = false;

    const forwardLog = (line: string): void => {
      const trimmedLine = line.trim();
      if (!trimmedLine.startsWith('{')) return;
      let parsed: WireLog;
      try {
        parsed = JSON.parse(trimmedLine) as WireLog;
      } catch {
        return;
      }
      const entry = parsed.log;
      if (!entry || typeof entry.message !== 'string') return;
      const rawLevel = typeof entry.level === 'string' ? entry.level.toLowerCase() : '';
      const method = LEVEL_METHOD[rawLevel as keyof typeof LEVEL_METHOD] ?? 'info';
      getLogger(['plugin', scope])[method](entry.message);
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(new Error(`plugin "${op}" timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    const settle = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
      stderrLine += chunk;
      let nl: number;
      while ((nl = stderrLine.indexOf('\n')) !== -1) {
        forwardLog(stderrLine.slice(0, nl));
        stderrLine = stderrLine.slice(nl + 1);
      }
    });

    child.on('error', (err: Error) => {
      settle(() => reject(new Error(`plugin spawn failed: ${err.message}`)));
    });

    child.on('close', (code: number | null) => {
      if (stderrLine.length > 0) {
        forwardLog(stderrLine);
        stderrLine = '';
      }
      settle(() => {
        const trimmed = stdout.trim();
        if (!trimmed) {
          reject(
            new Error(`plugin "${op}" produced no output (exit ${code})${stderr ? ': ' + stderr.slice(0, 500) : ''}`),
          );
          return;
        }

        let response: WireResponse;
        try {
          response = JSON.parse(trimmed) as WireResponse;
        } catch {
          reject(new Error(`plugin "${op}" returned invalid JSON: ${trimmed.slice(0, 200)}`));
          return;
        }

        if (response.ok) {
          resolve(response.result as T);
        } else {
          const message =
            typeof response.error?.message === 'string' ? response.error.message : `plugin "${op}" failed`;
          reject(new Error(message));
        }
      });
    });

    const request = JSON.stringify({ op, params });
    child.stdin.write(request + '\n', (err) => {
      if (err && !settled) {
        settle(() => reject(new Error(`failed to write to plugin stdin: ${err.message}`)));
        return;
      }
      child.stdin.end();
    });
  });
}

export async function loadSearchProvider(name?: string): Promise<SearchProvider | null> {
  const record = await findEnabledPlugin('search', name);
  if (!record) return null;

  let capabilities: PluginCapabilities;
  try {
    const desc = await invokePlugin<{
      name: string;
      kind: string;
      version?: string;
      capabilities: PluginCapabilities;
    }>(record.command, 'describe', {}, { name: record.name });

    if (desc.kind !== 'search') {
      return null;
    }
    capabilities = desc.capabilities;
  } catch {
    return null;
  }

  const provider: SearchProvider = {
    name: record.name,
    capabilities,

    async handleSearch(term, wikis, opts) {
      const result = await invokePlugin(
        record.command,
        'search',
        {
          term,
          wikis: toWireWikis(wikis),
          wiki: opts?.wiki,
          prefix: opts?.prefix,
          type: opts?.type,
          limit: opts?.limit,
          expansions: opts?.expansions,
        },
        { timeoutMs: SEARCH_TIMEOUT_MS, name: record.name },
      );
      return mapHits(result, wikis);
    },

    async reindex(wikis, opts) {
      const result = await invokePlugin<{ indexed?: number }>(
        record.command,
        'index',
        {
          wikis: toWireWikis(wikis),
          embed: opts?.embed,
        },
        { timeoutMs: LONG_TIMEOUT_MS, name: record.name },
      );
      return result?.indexed ?? 0;
    },

    async emitEvent(event, wiki, relPath, wikis) {
      try {
        const entry = wikis.find((w) => w.slug === wiki);
        await invokePlugin(
          record.command,
          'event',
          {
            event,
            wiki: entry ? { slug: entry.slug, path: entry.path } : { slug: wiki, path: '' },
            relPath,
            wikis: toWireWikis(wikis),
          },
          { name: record.name },
        );
      } catch {
        /* hooks are best-effort -- never surface into a mutation */
      }
    },

    async health(wikis): Promise<PluginHealth> {
      const result = await invokePlugin<{
        ready?: boolean;
        readiness?: PluginReadiness;
        diagnostics?: PluginHealth['diagnostics'];
      }>(record.command, 'health', { wikis: toWireWikis(wikis) }, { name: record.name });
      return {
        ready: result?.ready === true,
        readiness: result?.readiness,
        diagnostics: result?.diagnostics ?? [],
      };
    },
  };

  return provider;
}

export async function listSearchModes(): Promise<SearchMode[]> {
  const modes: SearchMode[] = [{ plugin: NATIVE_ENGINE, type: 'basic', label: 'native · bm25' }];
  const plugins = await listEnabledPlugins('search');
  for (const record of plugins) {
    const caps = record.capabilities;
    if (!caps) continue;
    for (const type of caps.searchTypes) {
      modes.push({ plugin: record.name, type, label: `${record.name} · ${type}` });
    }
  }
  return modes;
}

// helpers ---------------------------------------------------------------------

const LEVEL_METHOD = {
  trace: 'trace',
  debug: 'debug',
  info: 'info',
  warn: 'warn',
  warning: 'warn',
  error: 'error',
  fatal: 'fatal',
} as const satisfies Record<string, 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal'>;

function toWireWikis(wikis: WikiEntry[]): WireWiki[] {
  return wikis.map((w) => ({ slug: w.slug, path: w.path }));
}

function mapHits(result: unknown, wikis: WikiEntry[]): QueryHit[] {
  const raw = (result as { hits?: unknown } | undefined)?.hits;
  const hits = Array.isArray(raw) ? raw : [];
  const out: QueryHit[] = [];
  for (const item of hits) {
    if (typeof item !== 'object' || item === null) continue;
    const h = item as Partial<WireHit>;
    if (typeof h.wiki !== 'string' || typeof h.relPath !== 'string') continue;
    const title = typeof h.title === 'string' ? h.title : h.relPath;
    const wiki = wikis.find((w) => w.slug === h.wiki);
    const abs = wiki ? path.join(wiki.path, h.relPath) : h.relPath;
    out.push({
      wiki: h.wiki,
      path: abs,
      title,
      tags: Array.isArray(h.tags) ? h.tags.filter((t): t is string => typeof t === 'string') : [],
      snippet: typeof h.snippet === 'string' ? h.snippet : undefined,
      score: typeof h.score === 'number' ? h.score : undefined,
      docid: typeof h.docid === 'string' ? h.docid : undefined,
      rawChunk: typeof h.rawChunk === 'string' ? h.rawChunk : undefined,
      cleanedChunk: typeof h.cleanedChunk === 'string' ? h.cleanedChunk : undefined,
      line: typeof h.line === 'number' ? h.line : undefined,
      snippetFromBody: h.snippetFromBody === true ? true : undefined,
    });
  }
  return out;
}
