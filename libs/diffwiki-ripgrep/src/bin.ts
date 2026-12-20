/**
 * diffwiki-ripgrep plugin binary.
 *
 * Implements the diffwiki plugin protocol via `definePlugin()` from the SDK.
 * A single `fuzzy` search mode: `rg` (ripgrep) scans markdown for candidate
 * lines matching any query token, then `fzf --filter` fuzzy-ranks them against
 * the full query. No index, no models. Falls back to plain ripgrep order when
 * fzf isn't installed.
 *
 * @module
 */

import { definePlugin, ensureTool } from 'diffwiki-core/plugin';
import type {
  PluginDefinition,
  PluginLogFn,
  SearchParams,
  IndexParams,
  SetupParams,
  EventParams,
  HealthParams,
  SearchHandlerResult,
  IndexHandlerResult,
  SetupHandlerResult,
  EventHandlerResult,
  HealthHandlerResult,
} from 'diffwiki-core/plugin';
import {
  cheapTitle,
  fuzzyRank,
  fzfOnPath,
  parseRgLine,
  readFileLines,
  rgOnPath,
  runRg,
  spawnFzf,
  spawnRg,
} from './ripgrep.js';
import type { Wiki, Hit, Deps } from './types.js';

// Re-export types so existing imports from this module continue to resolve.
export type { Wiki, RgLine, Hit, Deps } from './types.js';

const VERSION = '0.4.0';

const RG_INSTALL = 'https://github.com/BurntSushi/ripgrep';
const FZF_INSTALL = 'https://github.com/junegunn/fzf';

function asWikis(raw: unknown): Wiki[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((w): w is Wiki => !!w && typeof (w as Wiki).slug === 'string' && typeof (w as Wiki).path === 'string')
    .map((w) => ({ slug: (w as Wiki).slug, path: (w as Wiki).path }));
}

/** Prefix-match `filePath` against wikis (longest first). Returns null if no match. */
export function matchWiki(filePath: string, wikis: Wiki[]): { wiki: string; relPath: string } | null {
  const sorted = [...wikis].sort((a, b) => b.path.length - a.path.length);
  for (const w of sorted) {
    const prefix = w.path.endsWith('/') ? w.path : w.path + '/';
    if (filePath.startsWith(prefix)) {
      return { wiki: w.slug, relPath: filePath.slice(prefix.length) };
    }
    if (filePath === w.path) {
      return { wiki: w.slug, relPath: '' };
    }
  }
  return null;
}

/** Build the plugin definition with injected rg/fzf spawn and file-read functions. */
export function makePluginDefinition(deps: Deps = {}): {
  definition: PluginDefinition;
  handlers: {
    search: (params: SearchParams, log: PluginLogFn) => Promise<SearchHandlerResult>;
    index: (params: IndexParams, log: PluginLogFn) => Promise<IndexHandlerResult>;
    setup: (params: SetupParams, log: PluginLogFn) => Promise<SetupHandlerResult>;
    onEvent: (params: EventParams, log: PluginLogFn) => Promise<EventHandlerResult>;
    health: (params: HealthParams, log: PluginLogFn) => Promise<HealthHandlerResult>;
  };
} {
  const spawnFn = deps.spawnFn ?? spawnRg;
  const fzfFn = deps.fzfFn ?? spawnFzf;
  const readFn = deps.readFn ?? readFileLines;
  const installFn = deps.installFn ?? ensureTool;

  const RG_SPEC = { command: 'rg', mise: 'ripgrep', brew: 'ripgrep', apt: 'ripgrep', manual: RG_INSTALL };
  const FZF_SPEC = { command: 'fzf', mise: 'fzf', brew: 'fzf', apt: 'fzf', manual: FZF_INSTALL };

  const handlers = {
    async search(params: SearchParams): Promise<SearchHandlerResult> {
      const term = params.term ?? '';
      const limit = params.limit && params.limit > 0 ? params.limit : 20;
      const pathPrefix = normalizeSearchPrefix(params.prefix);
      const { roots, activeWikis } = resolveSearchScope(asWikis(params.wikis), params.wiki);

      if (roots.length === 0 || term.trim().length === 0) {
        return { hits: [] };
      }

      const candidates = await runRg(spawnFn, term, roots, { limit });
      if (candidates.trim().length === 0) {
        return { hits: [] };
      }

      const { ranked, fuzzyRanked } = await rankCandidates(fzfFn, candidates, term);
      const hits = await collectSearchHits(ranked, activeWikis, pathPrefix, limit, readFn);
      if (fuzzyRanked && hits.length > 0) {
        assignRankScores(hits);
      }
      return { hits };
    },

    async index(): Promise<IndexHandlerResult> {
      return { indexed: 0 };
    },

    async setup(_params: SetupParams, log: PluginLogFn): Promise<SetupHandlerResult> {
      const steps: SetupHandlerResult['steps'] = [];

      // rg is required — auto-install via a detected manager (mise/brew); a hard
      // failure if it still can't be resolved.
      const rg = await installFn(RG_SPEC, { install: true, log });
      if (!rg.present) {
        log('error', `ripgrep (rg) unavailable — ${rg.message}`);
        steps.push({ step: 'verify-rg', ok: false, message: rg.message });
        return { ready: false, steps };
      }
      steps.push({ step: 'verify-rg', ok: true, message: rg.installed ? rg.message : undefined });

      // fzf is recommended, not required: without it search degrades to plain
      // ripgrep order, so setup still succeeds but flags a missing/uninstalled fzf.
      const fzf = await installFn(FZF_SPEC, { install: true, log });
      if (fzf.present) {
        steps.push({ step: 'verify-fzf', ok: true, message: fzf.installed ? fzf.message : undefined });
      } else {
        log('warn', `fzf unavailable — fuzzy ranking disabled (plain ripgrep results). ${fzf.message}`);
        steps.push({ step: 'verify-fzf', ok: false, message: fzf.message });
      }
      return { ready: true, steps };
    },

    async onEvent(): Promise<EventHandlerResult> {
      return { accepted: true };
    },

    async health(): Promise<HealthHandlerResult> {
      const rgPresent = await rgOnPath(spawnFn);
      const fzfPresent = rgPresent ? await fzfOnPath(fzfFn) : false;

      const diagnostics: HealthHandlerResult['diagnostics'] = [];
      if (rgPresent) {
        diagnostics.push({ level: 'ok', message: 'ripgrep ready' });
        diagnostics.push(
          fzfPresent
            ? { level: 'ok', message: 'fzf ready — fuzzy ranking enabled' }
            : {
                level: 'warn',
                message: `fzf not found — using plain ripgrep (no fuzzy ranking); install fzf: ${FZF_INSTALL}`,
              },
        );
      } else {
        diagnostics.push({ level: 'error', message: `ripgrep (rg) not found — install it: ${RG_INSTALL}` });
      }

      return {
        ready: rgPresent,
        readiness: {
          toolInstalled: rgPresent,
          modelsPresent: true,
          indexBuilt: true,
          docsIndexed: 0,
          embeddingsPending: 0,
          firstSearchCost: 'instant',
        },
        diagnostics,
      };
    },
  };

  const definition: PluginDefinition = {
    name: 'diffwiki-ripgrep',
    kind: 'search' as const,
    version: VERSION,
    capabilities: {
      searchTypes: ['fuzzy'],
      wikiFilter: true,
      events: false,
    },
    handlers,
  };

  return { definition, handlers };
}

/** Create the defined plugin with optional injected dependencies. */
export function createPlugin(deps?: Deps): ReturnType<typeof definePlugin> {
  const { definition } = makePluginDefinition(deps);
  return definePlugin(definition);
}

// Run when invoked as a binary.
createPlugin().run();

// helpers ---------------------------------------------------------------------

function normalizeSearchPrefix(prefix: unknown): string | null {
  if (typeof prefix !== 'string' || prefix.trim().length === 0) return null;
  return prefix
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
}

function resolveSearchScope(wikis: Wiki[], wikiParam: unknown): { roots: string[]; activeWikis: Wiki[] } {
  const wikiFilter = typeof wikiParam === 'string' && wikiParam.length > 0 ? wikiParam : null;
  if (wikiFilter === null) {
    return { roots: wikis.map((w) => w.path), activeWikis: wikis };
  }
  const found = wikis.find((w) => w.slug === wikiFilter);
  return found ? { roots: [found.path], activeWikis: [found] } : { roots: [], activeWikis: [] };
}

async function rankCandidates(
  fzfFn: NonNullable<Deps['fzfFn']>,
  candidates: string,
  term: string,
): Promise<{ ranked: string; fuzzyRanked: boolean }> {
  try {
    const fzfOut = await fuzzyRank(fzfFn, candidates, term);
    if (fzfOut.trim().length > 0) {
      return { ranked: fzfOut, fuzzyRanked: true };
    }
  } catch {
    /* fzf unavailable — fall back to ripgrep order */
  }
  return { ranked: candidates, fuzzyRanked: false };
}

async function collectSearchHits(
  ranked: string,
  activeWikis: Wiki[],
  pathPrefix: string | null,
  limit: number,
  readFn: NonNullable<Deps['readFn']>,
): Promise<Hit[]> {
  const seen = new Set<string>();
  const hits: Hit[] = [];
  for (const line of ranked.split('\n')) {
    if (hits.length >= limit) break;
    const parsed = parseRgLine(line);
    if (!parsed || seen.has(parsed.path)) continue;
    seen.add(parsed.path);

    const matched = matchWiki(parsed.path, activeWikis);
    if (!matched) continue;
    if (pathPrefix && matched.relPath !== pathPrefix && !matched.relPath.startsWith(`${pathPrefix}/`)) continue;

    const title = await cheapTitle(parsed.path, readFn);
    const snippet = parsed.text.trim();
    hits.push({
      wiki: matched.wiki,
      relPath: matched.relPath,
      title,
      snippet: snippet.length > 0 ? snippet : undefined,
    });
  }
  return hits;
}

function assignRankScores(hits: Hit[]): void {
  const total = hits.length;
  hits.forEach((hit, i) => {
    hit.score = Number(((total - i) / total).toFixed(3));
  });
}
