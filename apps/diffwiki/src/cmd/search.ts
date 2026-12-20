import type { Command } from 'commander';
import type { QueryOptions } from 'diffwiki-core';
import { indexWikis, normalizeEngineName, search, type SearchEngineName } from 'diffwiki-search';
import { collect, withErrors } from '../runtime';

// types -----------------------------------------------------------------------

interface QueryCliOpts {
  engine?: string;
  wiki?: string;
  prefix?: string;
  type?: string;
  lex: string[];
  vec: string[];
  hyde: string[];
  json?: boolean;
}

// api -------------------------------------------------------------------------

export function registerSearchCommands(program: Command): void {
  const searchCmd = program.command('search').description('Search articles and manage the index');

  searchCmd
    .command('query')
    .alias('q')
    .description('Search articles via the resolved search engine (native fallback if unavailable)')
    .option('--engine <name>', 'search engine (native, ripgrep, qmd; default: config defaultSearch, else native)')
    .option('-w, --wiki <slugs>', 'limit to wiki slug(s) (comma-separated)')
    .option('--prefix <folder>', 'limit to articles under a relative folder path prefix')
    .option('-t, --type <type>', 'search type (engine-defined, e.g. keyword|semantic|hybrid|fuzzy)')
    .option('--lex <query>', 'BM25 keyword variant (repeatable)', collect, [])
    .option('--vec <query>', 'semantic variant — a natural-language question (repeatable)', collect, [])
    .option('--hyde <query>', 'hypothetical-answer passage variant (repeatable)', collect, [])
    .option('--json', 'output search results as JSON')
    .argument('[term]', 'search term (used as ranking intent when variants are given)', '')
    .action(withErrors((term: string, opts: QueryCliOpts) => queryAction(term, opts)));

  searchCmd
    .command('index')
    .description('Rebuild the search index for index-backed engines (such as qmd)')
    .option('--engine <name>', 'search engine to index (default: config defaultSearch)')
    .option('--embed', 'also build vector embeddings (may download models on first run)')
    .action(withErrors((opts: { embed?: boolean; engine?: string }) => indexAction(opts)));
}

// helpers ---------------------------------------------------------------------

async function indexAction(opts: { embed?: boolean; engine?: string }): Promise<void> {
  const engine: SearchEngineName | undefined = opts.engine ? normalizeEngineName(opts.engine) : undefined;
  const result = await indexWikis({ embed: !!opts.embed, engine });
  if (result.skippedReason) {
    console.log(result.skippedReason);
    return;
  }
  console.log(`Indexed ${result.indexed} wiki(s) with ${result.engine}.`);
}

async function queryAction(
  term: string,
  opts: {
    engine?: string;
    wiki?: string;
    prefix?: string;
    type?: string;
    lex?: string[];
    vec?: string[];
    hyde?: string[];
    json?: boolean;
  },
): Promise<void> {
  const slugs = opts.wiki
    ? opts.wiki
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : undefined;
  const expansions = [
    ...(opts.lex ?? []).map((query) => ({ type: 'lex' as const, query })),
    ...(opts.vec ?? []).map((query) => ({ type: 'vec' as const, query })),
    ...(opts.hyde ?? []).map((query) => ({ type: 'hyde' as const, query })),
  ];
  const queryOpts: QueryOptions = {
    engine: opts.engine,
    wiki: slugs && slugs.length === 1 ? slugs[0] : slugs,
    prefix: opts.prefix,
    type: opts.type,
    ...(expansions.length > 0 ? { expansions } : {}),
  };
  const outcome = await search(term, queryOpts);
  if (opts.json) {
    console.log(JSON.stringify(outcome, null, 2));
    return;
  }
  const hits = outcome.hits;
  console.log(`${hits.length} result(s)`);
  for (const hit of hits) {
    const score = typeof hit.score === 'number' ? hit.score.toFixed(3) : '-';
    const line = `${score}\t${hit.wiki}\t${hit.title}\t${hit.path}`;
    console.log(hit.snippet ? `${line}\t${hit.snippet}` : line);
  }
  if (outcome.error) {
    console.error(`⚠ engine "${outcome.engine}" failed: ${outcome.error} — used native (${hits.length} results)`);
  }
}
