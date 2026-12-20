# `diffwiki-core` — software architecture

## Overview

`diffwiki-core` (`libs/diffwiki-core`) is the domain library powering both the `diffwiki` CLI (`apps/diffwiki`) and the SvelteKit web app (`apps/wiki`). It owns home initialization, `config.json` state, versioned migrations, collection and article storage, Git sync, template seeding/refresh, search orchestration, linting, and `doctor` diagnostics. Generic filesystem, process, SemVer, and pipeline utilities are delegated to `@diffwiki/tsutils`.

## Requirement

### Functional

- FR1: Manage `~/.diffwiki` (or `$DIFFWIKI_HOME`) layout, atomic `config.json` / `registry.json` persistence, and startup home-version guards.
- FR2: Run diffwiki-specific SemVer migration scripts via `@diffwiki/tsutils/migrations` and record `version` + `appliedMigrations` in `config.json`.
- FR3: Provide CRUD, frontmatter parsing, markdown rendering, link graphs, Git sync, and BM25/plugin search over global and in-repo collections.
- FR4: Seed and non-destructively refresh bundled authoring templates using SHA-256 baselines in `config.json` (`assetChecksums`).
- FR5: Surface structured health diagnostics through `doctor()` (home version, registry, collections, templates, and plugins) without mutating disk.

### Non-Functional

- NFR1: Library-only logging via LogTape (`getLogger`); never calls `configure()` so host apps control sinks and stdout cleanliness.
- NFR2: Publishable npm package (ESM + CJS + `.d.ts` via `tsup`) with private `@diffwiki/tsutils` bundled via `noExternal`.
- NFR3: Safe startup guards prevent older or newer CLIs from silently overwriting incompatible home data.

## Design

### Components and Responsibilities

```mermaid
flowchart TD
  Cli["apps/diffwiki (CLI)"] --> Core["libs/diffwiki-core"]
  Wiki["apps/wiki (SvelteKit)"] --> Core
  Core --> Home["home.ts / config.ts / migrate.ts"]
  Core --> Content["collections.ts / articles.ts / render.ts / graph.ts"]
  Core --> Sync["sync.ts / git.ts / forge.ts"]
  Core --> Ops["templates.ts / lint.ts / doctor.ts"]
  Core --> Search["query.ts / bm25.ts / plugins/"]
  Home --> TsUtils["@diffwiki/tsutils (bundled)"]
```

- `home.ts`, `config.ts`, `migrate.ts`: home bootstrap, atomic config store, startup `assertHomeCurrent()` guard, and `diffwikiMigrationContext` built on `@diffwiki/tsutils/migrations`.
- `registry.ts`, `collections.ts`, `articles.ts`, `meta.ts`: collection registration, article CRUD, and raw source metadata.
- `render.ts`, `browse.ts`, `graph.ts`, `site.ts`, `select.ts`: markdown/Shiki rendering, navigation trees, link graphs, and static-site data builders.
- `sync.ts`, `git.ts`, `forge.ts`: GitHub-backed global wiki pull/push/PR sync.
- `templates.ts`, `lint.ts`, `doctor.ts`: authoring template lifecycle, article validation, and read-only diagnostics.

### Data and Control Flow

Normal CLI commands and web API loaders pass through `assertHomeCurrent()` before reading `registry.json` or writing state. Homes with pending migrations throw `LegacyMigrationRequiredError`; homes newer than the running binary throw `HomeVersionTooNewError`. Maintenance flows (`diffwiki migrate`, `diffwiki update`) call `runMigrations()`, which delegates SemVer filtering, context creation, sequential execution, and rollback to `@diffwiki/tsutils/migrations` and atomically advances `config.json` after each completed step.

### Interfaces and Contracts

- Main entry (`diffwiki-core`): domain types, errors, config/home/migration APIs, collection/article/sync/browse/render/graph APIs, `templates`, `lint`, `doctor`, and `getLogger`.
- Subpath `diffwiki-core/bm25`: browser-safe BM25 tokenizer and scorer.
- Subpath `diffwiki-core/plugin`: search plugin authoring SDK.

## Implementation

### Topic Sub-Documents

Detailed design notes for complex subsystems live alongside this overview under `docs/architecture/`:

- `docs/architecture/collections.md` — collection registry and storage layout
- `docs/architecture/source-metadata.md` — raw source metadata mirrors
- `docs/architecture/graph/server.md` — `libs/diffwiki-graph` wikilink graph construction and filtering
- `docs/architecture/search.md` — native BM25 and search provider integration
- `docs/architecture/static-site-generation.md` — static export pipeline

### Build and Publishing

Built with `tsup` (`src/index.ts`, `src/plugin.ts`, `src/bm25.ts`). Private `@diffwiki/tsutils` is declared in `devDependencies` and bundled via `noExternal` so published tarballs have zero private workspace dependencies.

## References

- Source: `libs/diffwiki-core/src/`
- Generic utilities: `docs/architecture/tsutils.md`
- Monorepo overview: `docs/architecture.md`
