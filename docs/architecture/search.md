# `diffwiki-search` — software architecture

## Overview

`diffwiki-search` (`libs/diffwiki-search`) owns search indexing, query routing, BM25 ranking, and all built-in search providers (`native`, `ripgrep`, and `qmd`). It replaces the legacy dynamic subprocess plugin registry (`plugins.json`, `diffwiki-core/plugin`, `diffwiki-qmd`, `diffwiki-ripgrep`) with one unified `SearchProvider` contract built via `defineSearchProvider()`, so adding future search backends requires no dynamic plugin system.

## Requirement

- Provide runtime-agnostic BM25 tokenization and ranking via `diffwiki-search/bm25` with zero `node:*` or `diffwiki-core` runtime imports so live server search and static client-side search share one ranking engine.
- Unify all search backends (`bm25SearchProvider`, `ripgrepSearchProvider`, `qmdSearchProvider`) behind a single validated `SearchProvider` interface created via `defineSearchProvider()` and orchestrated through `SEARCH_PROVIDERS`.
- Drive alias normalization, mode listing, default mode resolution, search dispatch, optional indexing, and health checks exclusively from `SEARCH_PROVIDERS` metadata and hooks.
- Fall back to `bm25SearchProvider` (`native`) automatically when an external binary is missing or fails, surfacing the captured `error` without breaking callers.
- Enforce wiki slug, folder prefix, `system` audience, and static `private`/`draft` filtering consistently across live search and `buildPublishableSearchIndex()`.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  CLI["apps/diffwiki"] --> Search["libs/diffwiki-search (src/index.ts)"]
  Wiki["apps/wiki (server + export)"] --> Search
  WikiClient["apps/wiki (static client)"] --> Bm25["diffwiki-search/bm25"]
  Search --> Core["libs/diffwiki-core"]
  Search --> TsUtils["@diffwiki/tsutils (bundled)"]
  Search --> Provider["src/provider.ts (defineSearchProvider)"]
  Search --> Native["src/native.ts (bm25SearchProvider)"]
  Search --> Rg["src/ripgrep.ts (ripgrepSearchProvider)"]
  Search --> Qmd["src/qmd/engine.ts (qmdSearchProvider)"]
  Native --> Provider
  Rg --> Provider
  Qmd --> Provider
  Native --> Bm25
```

- `src/bm25.ts`: pure, browser-safe tokenizer (`tokenize`) and weighted BM25 ranker (`rankDocs`).
- `src/provider.ts`: `SearchProvider<N>` contract and `defineSearchProvider()` validator/freezer.
- `src/native.ts`: file-backed `nativeSearch`, `buildSearchIndex`, `buildPublishableSearchIndex`, and `bm25SearchProvider` (`nativeSearchProvider` alias).
- `src/ripgrep.ts`: direct `rg` candidate scan, optional `fzf --filter` fuzzy ranking, and `ripgrepSearchProvider`.
- `src/qmd/`: direct `qmd` CLI commands, warm MCP daemon client, snippet sanitizer, frontmatter-stripped mirror manager, and `qmdSearchProvider`.
- `src/index.ts`: `SEARCH_PROVIDERS` registry and provider-driven `normalizeEngineName`, `listSearchModes`, `resolveDefaultSearchMode`, `search`, `query`, `indexWikis`, and `checkSearchHealth`.

### Interfaces and Contracts

#### `SearchProvider<N extends string = string>` (`diffwiki-search`)

| Member | Type | Description |
| --- | --- | --- |
| `name` | `readonly N` | Canonical engine identifier (e.g. `'native'`, `'ripgrep'`, `'qmd'`). |
| `types` | `readonly [string, ...string[]]` | Supported sub-modes; the first entry is the provider's default type. |
| `aliases` | `readonly string[] \| undefined` | Optional legacy or alternate names normalized to `name`. |
| `modeLabels` | `Readonly<Record<string, string>> \| undefined` | Optional display labels per type (defaults to `` `${name} · ${type}` ``). |
| `isAvailable()` | `() => Promise<boolean>` | Probes whether the provider and its runtime dependencies are available. |
| `search(term, wikis, opts?)` | `(string, WikiEntry[], QueryOptions?) => Promise<QueryHit[]>` | Runs a query against the supplied wikis. |
| `index?(wikis, opts?)` | `(WikiEntry[], { embed?: boolean }?) => Promise<{ indexed: number }>` | Optional index rebuild hook for index-backed providers. |
| `checkHealth()` | `() => Promise<Diagnostic[]>` | Reports provider readiness diagnostics for `diffwiki doctor`. |

#### `diffwiki-search` Primary Exports

| Export | Kind | Description |
| --- | --- | --- |
| `defineSearchProvider(provider)` | Function | Validates non-empty `name`, `types`, and `aliases`, freezes metadata, and preserves literal types. |
| `SEARCH_PROVIDERS` | `readonly SearchProvider<SearchEngineName>[]` | Ordered built-in provider list: `[bm25SearchProvider, ripgrepSearchProvider, qmdSearchProvider]`. |
| `bm25SearchProvider` / `nativeSearchProvider` | `SearchProvider<'native'>` | Always-available built-in BM25 provider (`types: ['basic']`, label `'native · bm25'`). |
| `ripgrepSearchProvider` | `SearchProvider<'ripgrep'>` | Direct `rg` + optional `fzf` provider (`types: ['fuzzy']`, alias `'diffwiki-ripgrep'`). |
| `qmdSearchProvider` | `SearchProvider<'qmd'>` | Direct `qmd` CLI + warm MCP provider (`types: ['keyword', 'semantic', 'hybrid']`, alias `'diffwiki-qmd'`, implements `index`). |
| `normalizeEngineName(raw?)` | Function | Resolves canonical engine name from provider `name` and `aliases` (ignoring `:type` suffixes). |
| `listSearchModes()` | Function | Probes `SEARCH_PROVIDERS` availability in parallel and emits `SearchMode[]`. |
| `resolveDefaultSearchMode()` | Function | Resolves configured `defaultSearch` against provider availability and `types`, falling back to `native:basic`. |
| `search(term, opts?)` / `query(term, opts?)` | Function | Dispatches to the resolved provider, enforces wiki/prefix/audience filters, and falls back to `bm25SearchProvider` on error. |
| `indexWikis(opts?)` | Function | Invokes `provider.index()` or returns `skippedReason` if the resolved provider does not require indexing. |
| `checkSearchHealth()` | Function | Aggregates `provider.checkHealth()` across `SEARCH_PROVIDERS` and validates `defaultSearch`. |
| `buildSearchIndex(wiki?)` / `buildPublishableSearchIndex(opts?)` | Function | Builds serializable `SearchDoc[]` indexes with optional static `private`/`draft`/`system` filtering. |

#### `diffwiki-search/bm25` Browser-Safe Exports

| Export | Kind | Description |
| --- | --- | --- |
| `tokenize(text)` | Function | Lowercases and splits text into alphanumeric tokens. |
| `rankDocs(term, docs)` | Function | Pure, I/O-free BM25 scorer over weighted `title`, `tags`, `wiki`, and `body` fields. |
| `SearchDoc` / `RankableFields` | Type | Serializable pre-tokenized document and field contracts. |

## Implementation

Built with `tsup` (`src/index.ts` and `src/bm25.ts`, ESM + CJS + DTS). Private `@diffwiki/tsutils` is bundled via `noExternal: [/^@diffwiki\/tsutils/]`. External binaries (`rg`, `fzf`, `qmd`) are probed via `PATH` at runtime and remain optional. Adding a new search backend requires defining a `SearchProvider` with `defineSearchProvider()` and registering it in `SEARCH_PROVIDERS` (plus adding its name to `SearchEngineName` if built-in).

## References

- Source: `libs/diffwiki-search/src/`
- Consumers: `apps/diffwiki/src/`, `apps/wiki/src/lib/server/search.ts`, `apps/wiki/src/lib/data-source.ts`, `apps/wiki/bin/export.mjs`
