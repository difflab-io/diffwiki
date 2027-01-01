# `home.ts`, `config.ts`, `paths.ts`, `logger.ts`, `errors.ts` & `types.ts`: software architecture

## Overview

These foundational modules define `DIFFWIKI_HOME` path resolution (`paths.ts`), home bootstrapping (`home.ts`), atomic `config.json` persistence (`config.ts`), passive LogTape logging (`logger.ts`), the typed `DiffwikiError` hierarchy (`errors.ts`), and shared domain contracts (`types.ts`).

## Requirement

### Functional

- Resolve all `~/.diffwiki` paths relative to `DIFFWIKI_HOME` when set so tests and local dev stores stay isolated from `~/.diffwiki`.
- Read and atomically update `config.json` (`defaultWiki`, `defaultSearch`, `editor`, `showSystem`, `syncUser`, `version`, `appliedMigrations`, `assetChecksums`).
- Expose typed `DiffwikiError` subclasses for every operational failure mode so CLI and HTTP layers map status codes deterministically.

### Non-Functional

- Passive logging: `diffwiki-core` never calls LogTape `configure()` — host apps (`apps/diffwiki`, `apps/wiki`) own log sinks.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  All["All diffwiki-core modules"] --> Types["types.ts"]
  All --> Errors["errors.ts"]
  All --> Logger["logger.ts (@diffwiki/tsutils/logx)"]
  Home["home.ts"] --> Config["config.ts"]
  Home --> Migrate["migrate.ts"]
  Home --> Paths["paths.ts"]
  Config --> Paths
  Config --> Registry["registry.ts"]
```

### Interfaces and Contracts

```ts
import { ensureHome, getLogger, readConfig, resolveHome, setConfigValue, WikiReadOnlyError } from 'diffwiki-core';

const home = resolveHome();
await ensureHome();
await setConfigValue('defaultWiki', 'personal');
const cfg = await readConfig();
const log = getLogger('wikis');
```

#### `paths.ts`

```ts
function resolveHome(): string;
function wikisRegistryPath(): string;
function configPath(): string;
function wikisDir(): string;
function wikiDir(slug: string): string;
function wikiRepoDir(slug: string): string;
function wikiWorktreesDir(slug: string): string;
function wikiWorktreeDir(slug: string, branchSlug: string): string;
function wikiMetaDir(slug: string): string;
function templatesDir(): string;
function logsDir(): string;
```

#### `config.ts`, `home.ts` & `logger.ts`

```ts
function readConfig(): Promise<Config>;
function writeConfig(config: Config): Promise<void>;
function setConfigValue<K extends keyof Config>(key: K, value: Config[K]): Promise<Config>;
function clearConfigValue<K extends keyof Config>(key: K): Promise<Config>;
function getConfigValue<K extends keyof Config>(key: K): Promise<Config[K]>;
function showSystemEnabled(): Promise<boolean>;

function detectLegacyLayout(home?: string): Promise<string[]>;
function ensureHome(opts?: EnsureHomeOptions): Promise<void>;
function getLogger(scope: string): Logger;
function resolveLogLevel(env?: Record<string, string | undefined>): DiffwikiLogLevel;
```

#### `errors.ts` (Error Hierarchy)

All errors extend `DiffwikiError`:
- **Wikis & home:** `WikiExistsError`, `WikiNotFoundError`, `WikiAlreadyAddedError`, `WikiSourceNotFoundError`, `WikiReadOnlyError`, `NoDefaultWikiError`, `DirtyWikiCloneError`, `WorktreeNotAllowedError`, `LegacyMigrationRequiredError`, `HomeVersionTooNewError`.
- **Content & targets:** `ArticleNotFoundError`, `InvalidTargetError`, `InvalidExportSelectionError`.
- **Sync, drafts & forge:** `SyncNotLinkedError`, `SyncRemoteExistsError`, `SyncConflictError`, `DraftConflictError`, `AmbiguousDraftError`, `UnsupportedForgeError`, `ForgeUnavailableError`.

## Implementation

- `writeConfig()` uses `atomicWriteFile()` from `@diffwiki/tsutils/server/fsx`.

## References

- [Core Overview](index.md)
- Source: `libs/diffwiki-core/src/{home,config,paths,logger,errors,types}.ts`
