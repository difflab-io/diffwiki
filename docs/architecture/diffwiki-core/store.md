# `store/`: software architecture

## Overview

`libs/diffwiki-core/src/store/` (exported as `diffwiki-core/store`) owns the local Diffwiki store (`~/.diffwiki` or `DIFFWIKI_HOME`): directory layout and path resolution (`paths.ts`, `schema.ts`), home bootstrapping (`home.ts`), schema-v2 `wikis.json` registry persistence (`registry.ts`), and SemVer store layout migrations (`migrate.ts`, `migrations/*`) wrapped by `StoreService` (`service.ts`).

Strict boundary: `store/` enforces store location, directory structure, registry durability, and layout version safety. File parsing and domain content semantics live in [`articles.ts` (`ArticleService`)](articles.md) and [`meta.ts` (`MetaService`)](meta.md), never inside `store/`.

## Requirement

### Functional

- Resolve every `~/.diffwiki` directory and file path relative to `DIFFWIKI_HOME` when set (`resolveHome`, `resolveHomePaths`, `wikiRepoDir`, `wikiWorktreeDir`, `templatesDir`, `logsDir`).
- Bootstrap fresh stores (`ensureHome`) without overwriting legacy homes, seeding `wikis.json` v2 and stamping `config.json` version.
- Persist `wikis.json` atomically (`readRegistry`, `writeRegistry`, `registerWiki`, `unregisterWiki`) while guarding every read with `assertHomeCurrent()`.
- Detect home schema status (`fresh`, `current`, `migration-required`, `too-new`), block incompatible commands with `LegacyMigrationRequiredError` / `HomeVersionTooNewError`, and execute verified SemVer-ordered store migrations (`first-class-wikis` `0.0.0 -> 0.24.0`, `article-dirs-and-colocated-meta` `0.24.0 -> 0.27.0`).

### Non-Functional

- Strict separation: `store/registry.ts` and `StoreService` do not parse Markdown, frontmatter, or `.meta/` records.
- Safety: migrations verify copied files with byte counts and SHA-256 checksums, roll back newly created targets on conflict/failure, and keep legacy directories intact on disk.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  Callers["CLI, apps/wiki, services/, wikis.ts, doctor.ts"] --> StoreIndex["store/index.ts"]
  StoreIndex --> Service["store/service.ts (StoreService)"]
  StoreIndex --> Paths["store/paths.ts"]
  StoreIndex --> Schema["store/schema.ts (resolveHomePaths, parseWikiRegistry)"]
  StoreIndex --> Home["store/home.ts (ensureHome, detectLegacyLayout)"]
  StoreIndex --> Registry["store/registry.ts (readRegistry, registerWiki)"]
  StoreIndex --> Migrate["store/migrate.ts (assertHomeCurrent, runMigrations)"]

  Service --> Home
  Service --> Registry
  Service --> Migrate
  Service --> Schema
  Home --> Migrate
  Home --> Config["config/ (readConfig, writeConfig)"]
  Registry --> Migrate
  Registry --> Schema
  Migrate --> M1["store/migrations/first-class-wikis.ts"]
  Migrate --> M2["store/migrations/article-dirs-and-colocated-meta.ts"]
  Migrate --> Config
  Migrate --> TsMig["@diffwiki/tsutils/migrations + semver + server/fsx"]
```

### Data and Control Flow

```mermaid
stateDiagram-v2
  [*] --> Fresh: No config or legacy signals
  [*] --> LegacyV0: registry.json / collections/ detected
  LegacyV0 --> V024: first-class-wikis (0.0.0 -> 0.24.0)
  V024 --> V027: article-dirs-and-colocated-meta (0.24.0 -> 0.27.0)
  V027 --> Current: config.json version == targetVersion
  Current --> TooNew: detectedVersion > targetVersion
```

### Interfaces and Contracts

#### Using `StoreService` (`diffwiki-core/store`)

```ts
import { StoreService } from 'diffwiki-core/store';

const store = StoreService.create({ resolveHome: () => '/tmp/dw-home' });
const layout = store.paths();
const status = await store.detectHomeVersionStatus();
if (status.state === 'migration-required') {
  await store.runMigrations({ dryRun: false });
}
await store.ensureHome();
const registry = await store.readRegistry();
```

#### Layout & Schema (`store/paths.ts`, `store/schema.ts`)

```ts
const WIKI_REGISTRY_VERSION = 2 as const;

interface DiffwikiHomePaths {
  readonly home: string;
  readonly configFile: string;
  readonly registryFile: string;
  readonly wikisDir: string;
  readonly templatesDir: string;
  readonly logsDir: string;
  wikiDir(slug: string): string;
  wikiRepoDir(slug: string): string;
  wikiWorktreesDir(slug: string): string;
  wikiWorktreeDir(slug: string, branchSlug: string): string;
  wikiMetaDir(slug: string): string;
}

function resolveHome(): string;
function resolveHomePaths(home?: string): DiffwikiHomePaths;
function parseWikiRegistry(raw: unknown): WikiRegistry;
function wikisRegistryPath(home?: string): string;
function configPath(home?: string): string;
function wikisDir(home?: string): string;
function wikiDir(slug: string, home?: string): string;
function wikiRepoDir(slug: string, home?: string): string;
function wikiWorktreesDir(slug: string, home?: string): string;
function wikiWorktreeDir(slug: string, branch: string, home?: string): string;
function templatesDir(home?: string): string;
function logsDir(home?: string): string;
```

#### Bootstrap, Registry & Migrations (`store/home.ts`, `store/registry.ts`, `store/migrate.ts`)

```ts
interface HomeVersionStatus {
  state: 'fresh' | 'current' | 'migration-required' | 'too-new';
  detectedVersion: string | null;
  targetVersion: string;
  pendingMigrations: string[];
  legacySignals: string[];
}

function detectLegacyLayout(home?: string): Promise<boolean>;
function ensureHome(opts?: EnsureHomeOptions): Promise<void>;
function readRegistry(home?: string): Promise<WikiRegistry>;
function writeRegistry(registry: WikiRegistry, home?: string): Promise<void>;
function registerWiki(entry: WikiEntry, home?: string): Promise<void>;
function unregisterWiki(slug: string, home?: string): Promise<void>;
function normalizeSubPath(raw?: string): string;
function computeWikiId(repoRoot: string, subPath: string): Promise<string>;
function resolveTargetVersion(cliVersion?: string): string;
function detectHomeVersionStatus(opts?: DetectHomeVersionOptions): Promise<HomeVersionStatus>;
function assertHomeCurrent(opts?: DetectHomeVersionOptions): Promise<HomeVersionStatus>;
function runMigrations(opts?: RunMigrationsOptions): Promise<MigrationRunResult>;
```

#### `StoreService` (`store/service.ts`)

```ts
interface StoreServiceDeps extends BaseServiceDeps {
  readonly resolveHome: () => string;
}

interface StoreServiceApi {
  paths(home?: string): DiffwikiHomePaths;
  detectLegacyLayout(home?: string): Promise<boolean>;
  ensureHome(opts?: EnsureHomeOptions): Promise<void>;
  detectHomeVersionStatus(opts?: DetectHomeVersionOptions): Promise<HomeVersionStatus>;
  assertHomeCurrent(opts?: DetectHomeVersionOptions): Promise<HomeVersionStatus>;
  runMigrations(opts?: RunMigrationsOptions): Promise<MigrationRunResult>;
  readRegistry(home?: string): Promise<WikiRegistry>;
  writeRegistry(registry: WikiRegistry, home?: string): Promise<void>;
  registerWiki(entry: WikiEntry, home?: string): Promise<void>;
  unregisterWiki(slug: string, home?: string): Promise<void>;
}

const StoreService: ServiceFactory<StoreServiceDeps, StoreServiceApi>;
```

## Implementation

- `store/registry.ts` writes `wikis.json` atomically via `@diffwiki/tsutils/server/fsx` `atomicWriteFile()` and leaves `.meta/` seeding to higher-level wiki/meta operations.
- `first-class-wikis` consolidates legacy global collections into `~/.diffwiki/wikis/personal/repo/<topic>/`, preserving Git history, branches, drafts, and uncommitted edits.
- `article-dirs-and-colocated-meta` converts flat `<slug>.md`/`.mdx` leaves to `<slug>/index.md`/`.mdx`, rewrites relative links outside frontmatter/fences, copies legacy `wikis/<slug>/meta/` into colocated `.meta/`, and appends `SYNC_GITIGNORE_ENTRIES`.

## References

- [Core Overview](index.md)
- [`config/`](config.md)
- [`articles.ts`](articles.md)
- [`meta.ts`](meta.md)
- [User Guide: Wikis, Discovery & Policy](../../user-guide/wikis.md)
- Source: `libs/diffwiki-core/src/store/`
