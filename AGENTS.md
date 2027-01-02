# Repository rules

Use `mise run <task>` for build, test, lint, format, and E2E commands. Check
`mise tasks` before choosing a command. Keep repository maintenance scripts
(such as `skills:*`) inline in root `mise.toml` rather than in standalone
`scripts/` files.

## Workspace & UI

- Workspace structure is managed by Premise (`premise.yaml`): `apps/*`,
  `libs/*`, and `e2e/*` with Bun workspaces and per-project `mise.toml` files.
- Put generic, non-domain TypeScript utilities and library/runtime extensions (`fsx`, `gitx`, `processx`, `netx`, `logx`, `service`, `semver`, `migrations`, `pathx`, `slug`) in private `libs/tsutils` (`@diffwiki/tsutils`), organized as one submodule per extension family.
- Place Node/server-only utilities under `src/server/<module>` (exported as `./server/<module>`) and browser/client-only utilities under `src/client/<module>` (exported as `./client/<module>`) inside `@diffwiki/tsutils`; keep isomorphic utilities at `src/<module>`.
- Build domain services in `libs/*` with `defineService()` from `@diffwiki/tsutils/service`, accepting injectable dependencies and an optional LogTape logger (supporting JSONL debug logging) so services plug cleanly into CLI, web UI, hosted integrations, and tests.
- Keep configuration (`diffwiki-core/config` / `ConfigService`), storage (`diffwiki-core/store` / `StoreService`), and Git user identity and permission abilities (`UserService`) cleanly separated into typed modules and services rather than ad-hoc free-function submodules.
- Isolate TypeScript/JS CLI installation, shim detection, and package-manager update helpers in private `libs/tsinstall` (`@diffwiki/tsinstall`).
- Define every search backend in `libs/diffwiki-search` via `defineSearchProvider()` and register it in `SEARCH_PROVIDERS`; keep `libs/diffwiki-search/src/bm25.ts` free of Node, `@vscode/ripgrep`, and `diffwiki-core` runtime imports, and document server-only vs static-export availability in `docs/architecture/diffwiki-search.md`.
- Place end-to-end test suites under `e2e/` (`e2e/cli/`, `e2e/wiki/`) rather than inside `apps/*` package test directories.
- [Proposed] Name cross-package shared helper directories `common/` (for example `e2e/common/`) rather than `shared/`.
- Root `mise.toml` sets `DIFFWIKI_HOME` to `.tmp/diffwiki-home` so local
  development and migration testing never touch `~/.diffwiki`. Use
  `mise run store:import` (copy-only, skips `ui.json`), `mise run store:reset`,
  `mise run store:status`, and `mise run dev:{cli,ui,ui:prod,migrate}` for local
  work; pass `live` to `dev:cli` or `dev:ui` only when intentionally targeting
  `~/.diffwiki`.
- Keep custom UI primitives in private `libs/ui` (`@diffwiki/ui`) free of
  domain, router, and transport imports; reuse `@cloudvoyant/helical-react` and
  `@cloudvoyant/helical-ui` first.
- [Proposed] Isolate graph algorithms and client/server graph projections in `libs/diffwiki-graph` (`diffwiki-graph/server`, `diffwiki-graph/client`) rather than `libs/diffwiki-core`, and place graph architecture docs under `docs/architecture/diffwiki-graph/`.
- Maintain a `docs/architecture/<app-or-lib>.md` architecture doc for every top-level app and library (or `docs/architecture/<app-or-lib>/index.md` with focused submodule docs for complex ones — named `cli`, `app`, `diffwiki-core`, `diffwiki-graph`, `diffwiki-search`, `ui`, `tsutils`, `tsinstall`), scaffolded with Difflab `software-architecture-design` / `ui-component-architecture` templates showing public APIs, Mermaid calling/callee graphs, and core logic visualized. Use `index.md` (not `README.md`) as folder index files under `docs/`.
- Keep user-facing concept guides, CLI usage, and workflow docs under `docs/user-guide/` rather than mixing conceptual guides into `docs/architecture/`.
- Keep `diffwiki doctor` scoped to local Diffwiki installation and home health (home dir, migrations, registry, local paths, templates, UI server, CLI shims); keep remote repository governance and policy checks out of `doctor`.
- Document commands, functions, and APIs under `### Interfaces and Contracts` using subheadings with TypeScript type definitions, signatures, and runnable usage examples rather than Markdown tables; omit `FR`/`NFR` prefixes in `## Requirement`.

## Tests

- Colocate unit and integration tests beside source files as `*.spec.ts`; place end-to-end suites under `e2e/` (`e2e/cli/`, `e2e/wiki/`).
- Add unit or integration tests only when they guard important invariants not already covered by E2E tests; never duplicate E2E coverage.
- Structure BDD suites with `given` -> `when` -> `then` clauses (`describe('given ...')` -> `describe('when ...')` -> `it('then ...')` for multiple outcomes, or `it('when ..., then ...')` for a single leaf), phrased from the user's or client's perspective rather than internal function or implementation names.
- Organize each test into `// Arrange`, `// Act`, and `// Assert` sections. Keep setup in Arrange, the behavior under test in Act, and checks in Assert. Split independent behaviors into separate tests rather than interleaving actions and assertions. Shared setup and cleanup can remain in test hooks.
- Group test files into clear top-level sections using 80-column comment headers (`// fixtures`, `// unit`, `// integration`, `// e2e`, `// helpers`, followed by a space and hyphens through column 80; omit empty sections).
- [Proposed] Assert tight latency bounds (such as `<= 2000ms` and zero `/api/*` requests) in precomputed static-export E2E tests to verify precomputation eliminates runtime lag.
- Use offline recorded GitHub fixtures (`mise run e2e:cli`, `mise run e2e:wiki`) during inner-loop development and CI; run `mise run e2e:live` locally against `difflab-io/diffwiki-e2e` whenever git/GitHub behavior changes (sync, draft publishing, PRs, rulesets, remote auth, or fixtures) and once before opening or publishing a PR. Refresh committed recordings under `e2e/common/fixtures/github/` with `DIFFWIKI_LIVE_E2E=1 DIFFWIKI_RECORD_FIXTURES=1` when live repo metadata or rulesets change.
- Include full-page desktop (`1440x900`) screenshots of `/<wiki>/<slug>/meta` provenance views in UI and metadata verification evidence (showing formatted conversation blockquotes, doc excerpts, focused code diffs, metadata tables, and the nested `ON THIS PAGE` TOC with no broken `.meta/` links).

## TypeScript modules

In production modules, after imports, group declarations in this order: types,
public API, helpers.
Use `// types`, `// api`, and `// helpers` section labels, followed by a space
and hyphens through column 80. Keep implementation details in helpers; exported
functions and runtime constants belong in the API section. Omit empty sections.

- Implement app-level server services as classes accepting an options object with injectable dependencies and an optional LogTape logger (defaulting to a scoped logger via `createLibLogger`), keeping pure domain logic in `libs/*`.

## Git

Use Conventional Commits with an imperative subject of at most 72 characters.
Do not add AI attribution. Run appropriate checks before committing, pull with
rebase before pushing, and monitor CI for the pushed commit.

- Avoid keeping pure pass-through re-export shims just to keep a diff small; split mechanical import-rename cleanups into a dedicated PR in the stack.
