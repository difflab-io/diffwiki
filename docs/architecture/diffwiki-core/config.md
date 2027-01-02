# `config/`: software architecture

## Overview

`libs/diffwiki-core/src/config/` (exported as `diffwiki-core/config`) is the dedicated configuration submodule for `~/.diffwiki/config.json` and repository `diffwiki.yaml` validation. It has zero dependency on `store/` so configuration and store layers remain strictly acyclic.

## Requirement

### Functional

- Read and atomically persist `~/.diffwiki/config.json` (`defaultWiki`, `defaultSearch`, `editor`, `showSystem`, `syncUser`, `version`, `appliedMigrations`, `assetChecksums`).
- Validate mutable user keys (`assertMutableConfigKey`), `config.json` structure (`parseHomeConfig`), contribution modes (`isValidContributionMode`), and `diffwiki.yaml` schemas (`validateProjectConfig`).
- Expose `ConfigService` via `defineService()` with injectable `resolveHome`, `runner`, and LogTape `logger` for both local config I/O and protected `origin/main:diffwiki.yaml` policy reads.

### Non-Functional

- Acyclic layering: `config/` depends only on `@diffwiki/tsutils`, `errors.ts`, and `types.ts` (never on `store/` or `services/`).
- Atomicity: every write goes through `@diffwiki/tsutils/server/fsx` `atomicWriteFile()`.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  Callers["CLI, store/, services/, repo.ts, site.ts, templates.ts, doctor.ts"] --> ConfigIndex["config/index.ts"]
  ConfigIndex --> Schema["config/schema.ts (parseHomeConfig, validateProjectConfig)"]
  ConfigIndex --> IO["config/io.ts (readConfig, writeConfig, setConfigValue)"]
  ConfigIndex --> RepoCfg["config/repo-config.ts (diffwiki.yaml, protected reads, context.wikis)"]
  ConfigIndex --> Service["config/service.ts (ConfigService)"]
  Service --> IO
  Service --> RepoCfg
  IO --> Fsx["@diffwiki/tsutils/server/fsx (atomicWriteFile)"]
  RepoCfg --> Gitx["@diffwiki/tsutils/server/gitx + server/processx"]
  Service --> TsService["@diffwiki/tsutils/service (defineService)"]
```

### Interfaces and Contracts

#### Using `ConfigService` & Schemas (`diffwiki-core/config`)

```ts
import { ConfigService, parseHomeConfig, validateProjectConfig } from 'diffwiki-core/config';

const config = ConfigService.create({ resolveHome: () => '/tmp/dw-home' });
await config.setValue('editor', 'hx');
const homeCfg = await config.readHomeConfig();
const parsed = parseHomeConfig(homeCfg);
const project = await config.readProtectedProjectConfig('/path/to/repo');
if (project) {
  const check = validateProjectConfig(project);
  if (!check.ok) throw new Error(check.errors.join('; '));
}
```

#### Schema & Validation (`config/schema.ts`)

```ts
type MutableConfigKey = 'defaultWiki' | 'defaultSearch' | 'editor' | 'showSystem' | 'syncUser';

interface ConfigValidationResult<T> {
  readonly ok: boolean;
  readonly value?: T;
  readonly errors: readonly string[];
}

const RESERVED_CONFIG_KEYS: ReadonlySet<string>;
const KNOWN_SEARCH_ENGINES: ReadonlySet<string>;
const CONTRIBUTION_MODES: ReadonlySet<ContributionMode>;

function parseHomeConfig(raw: unknown): Config;
function assertMutableConfigKey(key: string): void;
function isValidContributionMode(value: unknown): value is ContributionMode;
function validateProjectConfig(config: ProjectConfig): ConfigValidationResult<ProjectConfig>;
```

#### File I/O (`config/io.ts`)

```ts
function readConfig(home?: string): Promise<Config>;
function writeConfig(config: Config, home?: string): Promise<void>;
function setConfigValue(key: string, value: string, home?: string): Promise<void>;
function clearConfigValue(key: string, home?: string): Promise<void>;
function getConfigValue(key: string, home?: string): Promise<string | undefined>;
function showSystemEnabled(home?: string): Promise<boolean>;
```

#### Repository `diffwiki.yaml` & Context (`config/repo-config.ts`)

```ts
const PROJECT_CONFIG_FILE = 'diffwiki.yaml';

interface ReadProtectedConfigOptions {
  baseBranch?: string;
  runner?: CommandRunner;
}

function readProjectConfig(dir: string): Promise<ProjectConfig | undefined>;
function readProtectedProjectConfig(repoRoot: string, opts?: ReadProtectedConfigOptions): Promise<ProjectConfig | undefined>;
function readContext(dir: string): Promise<ProjectContext | undefined>;
function readContextWikis(dir: string): Promise<string[]>;
function setContextWikis(dir: string, wikis: string[], paths?: string[]): Promise<string>;
function readSiteConfig(dir: string): Promise<SiteConfig>;
```

#### `ConfigService` (`config/service.ts`)

```ts
interface ConfigServiceDeps extends BaseServiceDeps {
  readonly resolveHome: () => string;
  readonly runner: CommandRunner;
}

interface ConfigServiceApi {
  readonly projectConfigFile: string;
  readHomeConfig(home?: string): Promise<Config>;
  writeHomeConfig(config: Config, home?: string): Promise<void>;
  getValue(key: string): Promise<string | undefined>;
  setValue(key: string, value: string): Promise<void>;
  clearValue(key: string): Promise<void>;
  isShowSystemEnabled(): Promise<boolean>;
  readProjectConfig(dir: string): Promise<ProjectConfig | undefined>;
  readProtectedProjectConfig(
    repoRoot: string,
    opts?: Omit<ReadProtectedConfigOptions, 'runner'>,
  ): Promise<ProjectConfig | undefined>;
  readContext(dir: string): Promise<ProjectContext | undefined>;
  readContextWikis(dir: string): Promise<string[]>;
  setContextWikis(dir: string, wikis: string[], paths?: string[]): Promise<string>;
  readSiteConfig(dir: string): Promise<SiteConfig>;
}

const ConfigService: ServiceFactory<ConfigServiceDeps, ConfigServiceApi>;
```

## Implementation

- `RESERVED_CONFIG_KEYS` (`version`, `appliedMigrations`, `assetChecksums`) rejects accidental user overrides via `diffwiki config set`.
- Validating `defaultWiki` reads `wikis.json` directly from the resolved home path without importing `store/`, preventing circular dependencies.

## References

- [Core Overview](index.md)
- [`store/`](store.md)
- [`services/`](services.md)
- Source: `libs/diffwiki-core/src/config/`
