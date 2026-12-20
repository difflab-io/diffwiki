/**
 * Minimal MCP Streamable-HTTP client for the qmd warm daemon.
 *
 * @module
 */

import type { FetchFn, McpSearchArgs, QmdRow } from './types';

// types -----------------------------------------------------------------------

interface QmdSearchSpec {
  type: 'lex' | 'vec' | 'hyde';
  query: string;
}

interface McpResultRow {
  file?: unknown;
  title?: unknown;
  score?: unknown;
  snippet?: unknown;
  docid?: unknown;
  line?: unknown;
}

// api -------------------------------------------------------------------------

export function searchesForType(type: string, query: string): { searches: QmdSearchSpec[]; rerank: boolean } {
  switch (type) {
    case 'semantic':
      return {
        searches: [
          { type: 'vec', query },
          { type: 'hyde', query },
        ],
        rerank: false,
      };
    case 'hybrid':
      return {
        searches: [
          { type: 'lex', query },
          { type: 'vec', query },
          { type: 'hyde', query },
        ],
        rerank: true,
      };
    case 'keyword':
    default:
      return { searches: [{ type: 'lex', query }], rerank: false };
  }
}

export async function mcpSearch(baseUrl: string, args: McpSearchArgs, fetchFn: FetchFn): Promise<QmdRow[]> {
  const initRes = await fetchFn(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: MCP_HEADERS_BASE,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'diffwiki', version: '1' },
      },
    }),
  });
  if (!initRes.ok) throw new Error(`mcp: initialize failed with HTTP ${initRes.status}`);
  const sessionId = initRes.headers.get('mcp-session-id');
  if (!sessionId) throw new Error('mcp: initialize returned no mcp-session-id header');
  await initRes.text();

  const derived = searchesForType(args.type, args.term);
  const searches = args.expansions && args.expansions.length > 0 ? args.expansions : derived.searches;
  const queryArgs: Record<string, unknown> = {
    searches,
    intent: args.term,
    limit: args.limit,
    minScore: args.minScore ?? 0,
    rerank: derived.rerank,
  };
  if (args.collection && args.collection.length > 0) {
    queryArgs.collections = [args.collection];
  }

  const callRes = await fetchFn(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: { ...MCP_HEADERS_BASE, 'mcp-session-id': sessionId },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'query', arguments: queryArgs },
    }),
  });
  if (!callRes.ok) throw new Error(`mcp: tools/call failed with HTTP ${callRes.status}`);
  const parsed = parseJsonRpc(await callRes.text());
  const result = parsed.result as { structuredContent?: { results?: unknown } } | undefined;
  const rawRows = result?.structuredContent?.results;
  if (!Array.isArray(rawRows)) return [];

  return rawRows.map((raw): QmdRow => {
    const row = raw as McpResultRow;
    return {
      file: typeof row.file === 'string' ? row.file : undefined,
      title: typeof row.title === 'string' ? row.title : undefined,
      score: typeof row.score === 'number' ? row.score : undefined,
      bestChunk: typeof row.snippet === 'string' ? row.snippet : undefined,
      docid: typeof row.docid === 'string' ? row.docid : undefined,
      line: typeof row.line === 'number' ? row.line : undefined,
    };
  });
}

// helpers ---------------------------------------------------------------------

const MCP_HEADERS_BASE: Record<string, string> = {
  'Content-Type': 'application/json',
  Accept: 'application/json, text/event-stream',
};

function parseJsonRpc(text: string): { result?: unknown; error?: { message?: string } } {
  let payload = text.trim();
  if (payload.startsWith('event:') || payload.startsWith('data:')) {
    const dataLine = payload.split('\n').find((l) => l.startsWith('data:'));
    if (!dataLine) throw new Error('mcp: no data frame in SSE response');
    payload = dataLine.slice('data:'.length).trim();
  }
  const parsed = JSON.parse(payload) as { result?: unknown; error?: { message?: string } };
  if (parsed.error) throw new Error(`mcp: JSON-RPC error: ${parsed.error.message ?? 'unknown'}`);
  return parsed;
}
