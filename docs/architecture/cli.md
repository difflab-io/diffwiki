# `cli` (`apps/diffwiki`): software architecture

## Overview

`apps/diffwiki` (`diffwiki`, Apache-2.0) is the Commander CLI entrypoint for Diffwiki. It exposes human-readable and `--json` commands for managing wikis, drafts, articles, tags, Git sync, provenance metadata, search, linting, templates, static site export, local web UI lifecycle, self-updates, migrations, and local installation diagnostics.

All domain logic lives in `diffwiki-core`, search execution lives in `diffwiki-search`, package-manager self-update and shim detection live in `@diffwiki/tsinstall`, and the web UI runs out-of-process through `diffwiki-app` (`apps/wiki`).

## Requirement

### Functional

- Expose one-family-per-file Commander command modules covering wikis, drafts, articles, tags, sync, search, metadata, templates, lint, context, config, site export/preview, UI server lifecycle, migrations, updates, and local doctor checks.
- Enforce home schema currency before normal commands via a centralized runtime wrapper (`withErrors`) while allowing recovery commands (`doctor`, `migrate`, `update`) to run when migrations are pending.
- Keep stdout clean and machine-parseable when `--json` is passed, routing diagnostic logs strictly through LogTape sinks configured by the CLI entrypoint.
- Launch `diffwiki-app` (`apps/wiki`) for `ui up`, `site preview`, and `site export` without bundling the SvelteKit app into the CLI package, pinning `npx` fallback to the CLI's own version.
- Manage background UI server processes safely (`ui up | open | status | down`), detecting stale/drifted servers and restarting cleanly during `diffwiki update` and `diffwiki doctor --fix`.

### Non-Functional

- Isolation: construct a fresh `Command` instance on every `createProgram()` call so CLI E2E tests stay completely isolated.
- Packaging: bundle private `@diffwiki/tsutils`, `@diffwiki/tsinstall`, and `diffwiki-search` into the published `diffwiki` CLI tarball under Apache-2.0 while resolving `diffwiki-app` at runtime.
- Diagnostics: surface typed `DiffwikiError` messages cleanly with consistent non-zero exit codes and actionable recovery commands (`diffwiki migrate`, `diffwiki pull --continue`, `diffwiki update`).

## Design

### Components and Responsibilities

```mermaid
flowchart TD
  Bin["src/bin.ts<br/>process entrypoint"] --> Log["src/logging.ts<br/>configureCliLogging()"]
  Bin --> Cli["src/cli.ts<br/>createProgram()"]
  Cli --> CmdIdx["src/cmd/index.ts<br/>registerCommands()"]

  CmdIdx --> CoreCmds["cmd/{wiki,draft,article,tags,sync,meta,lint,context,config,templates,migrate}.ts"]
  CmdIdx --> SearchCmd["cmd/search.ts"]
  CmdIdx --> SiteCmd["cmd/site.ts"]
  CmdIdx --> UiCmd["cmd/ui.ts"]
  CmdIdx --> OpsCmd["cmd/{doctor,update}.ts"]

  CoreCmds --> Runtime["src/runtime.ts<br/>withErrors(), assertHomeCurrent()"]
  SearchCmd --> Search["diffwiki-search"]
  SiteCmd --> Exporter["src/exporter.ts + src/preview.ts"]
  Exporter --> AppLauncher["src/app.ts<br/>resolveAppLaunch()"]
  UiCmd --> UiSrv["src/ui-server.ts<br/>startUi, stopUi, inspectUiServer, reconcileUiServer"]
  UiSrv --> AppLauncher
  OpsCmd --> Updater["src/update.ts<br/>runUpdate, detectShims, updateInstalledSkills"]
  Updater --> TsInstall["@diffwiki/tsinstall"]
  OpsCmd --> UiSrv
  CoreCmds --> Core["diffwiki-core"]
```

- `src/bin.ts`, `src/cli.ts`, `src/logging.ts`: parse global `--verbose`/`--log` flags, configure LogTape file/stderr sinks (never polluting stdout), and invoke `createProgram().parseAsync()`.
- `src/runtime.ts`: wraps every command action in `withErrors()`, guarding home schema version via `assertHomeCurrent()` (opt-out via `{ guardHome: false }`), formatting `DiffwikiError` failures, and flagging stale UI server drift warnings.
- `src/cmd/*.ts`: thin, one-family-per-file Commander command modules that parse flags, delegate to libraries, and format human or `--json` output.
- `src/app.ts`: resolves how to launch `diffwiki-app` (`DIFFWIKI_APP_CMD` → `DIFFWIKI_APP_SPEC` → workspace `apps/wiki/bin/` → co-installed `diffwiki-app` → `npx -y diffwiki-app@<version>`).
- `src/ui-server.ts`: manages `~/.diffwiki/ui.json` PID/port state, `/api/health` probing, browser opening, version-drift detection, and `reconcileUiServer()`.
- `src/exporter.ts`, `src/preview.ts`: drive `diffwiki-app` (`wiki-server.mjs export` and preview server) for `diffwiki site export` and `diffwiki site preview`.
- `src/update.ts`: orchestrates package-manager CLI upgrades via `@diffwiki/tsinstall`, runs pending migrations, refreshes bundled templates, updates installed agent skills, and reconciles any running UI server.

### Data and Control Flow

```mermaid
sequenceDiagram
  participant User as Terminal / Agent
  participant Bin as bin.ts + cli.ts
  participant Rt as runtime.ts (withErrors)
  participant Cmd as cmd/<family>.ts
  participant Core as diffwiki-core / diffwiki-search
  participant App as app.ts -> diffwiki-app

  User->>Bin: diffwiki <command> [flags]
  Bin->>Rt: Invoke guarded action
  Rt->>Core: assertHomeCurrent() (unless guardHome: false)
  Rt->>Cmd: Execute command handler
  alt Domain / search command
    Cmd->>Core: Call library API
    Core-->>Cmd: Typed result or DiffwikiError
  else UI / site command
    Cmd->>App: resolveAppLaunch() -> spawn diffwiki-app
    App-->>Cmd: Server health / static bundle output
  end
  Cmd-->>User: Human summary or --json stdout
```

### Interfaces and Contracts

#### Usage & Core Types

```ts
import { createProgram } from './cli';
import { resolveAppLaunch, type AppLaunch } from './app';
import { parseDraftSelector } from './cmd/draft';
import { inspectUiServer, reconcileUiServer } from './ui-server';
import { runUpdate } from './update';

const program = createProgram();
await program.parseAsync(['node', 'diffwiki', 'draft', 'list', 'personal', '--json']);

const launch: AppLaunch = resolveAppLaunch({ localBin: 'wiki-server.mjs' });
const selector = parseDraftSelector({ learning: 'recipes' }); // { scope: 'learning', topic: 'recipes' }
const ui = await inspectUiServer();
if (ui.status === 'stale') await reconcileUiServer({ restart: true });
await runUpdate({ dryRun: true });
```

```ts
interface AppLaunch {
  cmd: string;
  args: string[];
  source: 'override' | 'spec' | 'local' | 'installed' | 'npx';
  spec: string;
}

interface UiInspection {
  status: 'running' | 'current' | 'stale' | 'dead' | 'stopped';
  state?: { pid: number; port: number; url: string; version?: string };
  reasons: string[];
}

interface WithErrorsOptions {
  guardHome?: boolean;
}
```

#### Command Modules (`apps/diffwiki/src/cmd/`)

##### Wikis & Migrations (`wiki.ts`, `migrate.ts`)

```bash
diffwiki list | add | init | rename | remove | refresh | edit
diffwiki migrate [--target <dir>] [--dry-run] [--json]
```

Delegates to `diffwiki-core` (`wikis.ts`, `migrate.ts`). `diffwiki rename <slug> --title <name> [--sync-config] [--json]` updates a wiki's display title without changing its stable slug or clone path.

##### Drafts & Publishing (`draft.ts`)

```bash
diffwiki draft list | create | update | edit | discard | delete | publish
```

Parses mutually exclusive `--personal` / `--learning` / `--pr` / `--branch` via `parseDraftSelector()` and delegates to `drafts/`.

##### Articles & Tags (`article.ts`, `tags.ts`)

```bash
diffwiki article create | remove | edit | history
diffwiki tags add | remove | set
```

Delegates to `articles.ts` and `history.ts`.

##### Git Sync (`sync.ts`)

```bash
diffwiki link | pull | push | sync | status
```

Delegates to `sync.ts` and `drafts/` (`pushLearningTopic`).

##### Metadata, Templates & Quality (`meta.ts`, `templates.ts`, `lint.ts`, `context.ts`, `config.ts`)

```bash
diffwiki meta init | new | deprecate | reindex
diffwiki templates init | refresh | list
diffwiki lint | context | config
```

##### Search (`search.ts`)

```bash
diffwiki search query | index
```

Delegates to `diffwiki-search`.

##### Site, UI Daemon & Local Ops (`site.ts`, `ui.ts`, `doctor.ts`, `update.ts`)

```bash
diffwiki site preview | export
diffwiki ui up | open | status | down
diffwiki doctor [--fix] [--json]
diffwiki update
```

Delegates to `exporter.ts`, `preview.ts`, `ui-server.ts`, `update.ts`, `diffwiki-core`, `diffwiki-search`, and `@diffwiki/tsinstall`.

## Implementation

### Templates & Bundled Assets

`apps/diffwiki/templates/` holds the canonical Markdown templates for articles (`guide`, `recipe`, `recipe-with-steps`, `reference`, `collection-index`) and provenance metadata (`session-learning`, `pr-learning`, `codebase-learning`, `external-source-learning`, `incident-learning`, `dream-learning`, `session-summary`, `external-source-extract`). `mise run skills:build` vendors these templates into `skills/shared/references/templates/` and all `skills/dw-*/references/templates/`, verified by `mise run skills:validate`.

### Local Doctor Boundary

`diffwiki doctor` (`cmd/doctor.ts`) combines `diffwiki-core`'s local `doctor()` checks with `checkSearchHealth()`, `inspectUiServer()`, and `detectShims()`. Remote repository collaboration policy checks live on `UserService.inspectRepositoryPolicies()` and remain decoupled from `doctor`.

## References

- [User Guide: CLI & Web UI Reference](../user-guide/cli-and-ui.md)
- [`diffwiki-core` Architecture](diffwiki-core/index.md)
- [`app` (`apps/wiki`) Architecture](app/index.md)
- [`@diffwiki/tsinstall` Architecture](tsinstall.md)
- Source: `apps/diffwiki/src/`
