# `diffwiki-search` — software architecture

## Overview

`diffwiki-search` (`libs/diffwiki-search`) owns search indexing, query routing, BM25 ranking, and all built-in search backends (`native`, `ripgrep`, and `qmd`). It replaces the legacy dynamic subprocess plugin registry (`plugins.json`, `diffwiki-core/plugin`, `diffwiki-qmd`, `diffwiki-ripgrep`) with one direct, typed library boundary.

## Requirement

- Provide runtime-agnostic BM25 tokenization and ranking via `diffwiki-search/bm25` so live server search and static client-side search share one ranking engine.
- Support direct `native` (BM25), `ripgrep` (`rg` + optional `fzf`), and `qmd` (keyword, semantic, hybrid with stripped frontmatter mirrors and warm MCP daemon) engines behind `search()` and `indexWikis()`.
- Fall back to `native` BM25 automatically when an external binary is missing or fails, surfacing the captured `error` without breaking callers.
- Enforce wiki slug, folder prefix, `system` audience, and static `private`/`draft` filtering consistently across live search and `buildPublishableSearchIndex()`.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  CLI["apps/diffwiki"] --> Search["libs/diffwiki-search"]
  Wiki["apps/wiki (server + export)"] --> Search
  WikiClient["apps/wiki (static client)"] --> Bm25["diffwiki-search/bm25"]
  Search --> Core["libs/diffwiki-core"]
  Search --> TsUtils["@diffwiki/tsutils (bundled)"]
  Search --> Native["src/native.ts (BM25 + index)"]
  Search --> Rg["src/ripgrep.ts (rg + fzf)"]
  Search --> Qmd["src/qmd/* (qmd CLI + warm MCP)"]
```

- `src/bm25.ts`: pure, browser-safe tokenizer (`tokenize`) and weighted BM25 ranker (`rankDocs`).
- `src/native.ts`: file-backed `nativeSearch`, `buildSearchIndex`, and `buildPublishableSearchIndex`.
- `src/ripgrep.ts`: direct `rg` candidate scan and optional `fzf --filter` fuzzy ranking (`searchRipgrep`, `checkRipgrepHealth`).
- `src/qmd/`: direct `qmd` CLI commands, warm MCP daemon client, snippet sanitizer, and frontmatter-stripped mirror manager (`searchQmd`, `indexQmd`, `checkQmdHealth`).
- `src/index.ts`: engine normalization (mapping legacy `diffwiki-qmd` / `diffwiki-ripgrep` values), `search`, `query`, `indexWikis`, `listSearchModes`, `resolveDefaultSearchMode`, and `checkSearchHealth`.

### Interfaces and Contracts

- `diffwiki-search`: `normalizeEngineName`, `search`, `query`, `nativeSearch`, `indexWikis`, `listSearchModes`, `resolveDefaultSearchMode`, `checkSearchHealth`, `buildSearchIndex`, `buildPublishableSearchIndex`.
- `diffwiki-search/bm25`: `tokenize`, `rankDocs`, `SearchDoc`, `RankableFields`.

## Implementation

Built with `tsup` (`src/index.ts` and `src/bm25.ts`, ESM + CJS + DTS). Private `@diffwiki/tsutils` is bundled via `noExternal: [/^@diffwiki\/tsutils/]`. External binaries (`rg`, `fzf`, `qmd`) are probed via `PATH` at runtime and remain optional.

## References

- Source: `libs/diffwiki-search/src/`
- Consumers: `apps/diffwiki/src/`, `apps/wiki/src/lib/server/search.ts`, `apps/wiki/src/lib/data-source.ts`, `apps/wiki/bin/export.mjs`
