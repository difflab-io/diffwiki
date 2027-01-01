# `diffwiki-core` Services (`config/`, `store/`, `services/`): software architecture

## Overview

`diffwiki-core` exposes DI-friendly domain services built with `defineService()` from `@diffwiki/tsutils/service` across three clean subpaths:

- `diffwiki-core/config` (`ConfigService` + schema validators for `~/.diffwiki/config.json` and `diffwiki.yaml`).
- `diffwiki-core/store` (`StoreService` + home paths, schema-v2 `wikis.json`, migrations, articles, and `.meta/` storage).
- `diffwiki-core/services` (`UserService`, `CoreWikiService`, `HistoryService`, `CoreDraftService`, `PublishService`, `SyncService`, and `createCoreServices()`).

Every service accepts injectable dependencies (custom `runner`, `forge`, `forgeFactory`, `resolveHome`, and LogTape `logger`) and emits structured debug events compatible with JSONL logging (`createJsonlSink` / `DIFFWIKI_LOG_FORMAT=jsonl`). `UserService` replaces the former ad-hoc `governance` module as the boundary for Git-based user identities, wiki abilities, and repository collaboration policy checks, preparing for hosted `AuthService` implementations in Difflab.

## Requirement

### Functional

- Construct isolated or shared service graphs via `createCoreServices(options?)` with a single set of DI overrides (`resolveHome`, `runner`, `forge`, `forgeFactory`, `logger`, or custom `config`/`store`/`user` implementations).
- Validate home `config.json` and repository `diffwiki.yaml` through typed schemas (`parseHomeConfig`, `assertMutableConfigKey`, `validateProjectConfig`) in `diffwiki-core/config`.
- Centralize home layout paths (`resolveHomePaths`), migrations, `wikis.json` registry persistence, directory articles, and colocated `.meta/` storage behind `StoreService`.
- Resolve Git/forge user identities (`resolveIdentity`), evaluate wiki read/write/publish abilities (`evaluateAbilities`, `assertCanWrite`), and inspect repository branch-protection / `CODEOWNERS` policy compatibility (`inspectRepositoryPolicies`) through `UserService`.
- Emit structured LogTape debug events across service boundaries so CLI and E2E harnesses can verify internal transitions through JSONL logs.

### Non-Functional

- Pluggability: CLI (`apps/diffwiki`), local web UI (`apps/wiki`), and hosted Difflab mount the same service interfaces while swapping auth/forge/storage implementations without changing route or command code.
- Testability: every service supports deterministic unit and integration tests with stubbed `CommandRunner`, `ForgeAdapter`, and in-memory JSONL log capture.

## Design

### Components and Responsibilities

```mermaid
flowchart TD
  Container["createCoreServices(options)"] --> Config["ConfigService (config/service.ts + config/schema.ts)"]
  Container --> Store["StoreService (store/service.ts + store/schema.ts)"]
  Container --> User["UserService (services/user.ts)"]
  Container --> Wiki["CoreWikiService (services/wiki.ts)"]
  Container --> History["HistoryService (services/history.ts)"]
  Container --> Draft["CoreDraftService (services/draft.ts)"]
  Container --> Publish["PublishService (services/publish.ts)"]
  Container --> Sync["SyncService (services/sync.ts)"]

  User --> Config
  Wiki --> User
  Draft --> User
  Publish --> User
  Sync --> User

  Config --> TsService["@diffwiki/tsutils/service (defineService)"]
  Store --> TsService
  User --> TsService
  User --> Gitx["@diffwiki/tsutils/server/gitx"]
  Config --> Processx["@diffwiki/tsutils/server/processx"]
```

### Data and Control Flow

```mermaid
sequenceDiagram
  participant Host as CLI / apps/wiki / Hosted Difflab
  participant Factory as createCoreServices({ logger, forgeFactory, user })
  participant User as UserService
  participant Draft as CoreDraftService
  participant Log as JSONL LogTape Sink

  Host->>Factory: Compose services with DI overrides
  Host->>User: assertCanWrite(entry, 'edit draft', { actor })
  User->>Log: debug("user.abilities.evaluated", { wiki, actor, canWrite })
  Host->>Draft: write(wiki, slug, { selector, body, baseSha })
  Draft->>Log: debug("draft.written", { wiki, slug, branch, prNumber })
  Draft-->>Host: WriteDraftArticleResult
```

### Interfaces and Contracts

#### Composing Services (`diffwiki-core/services`)

```ts
import { createJsonlSink, createLibLogger } from '@diffwiki/tsutils/logx';
import { createCoreServices } from 'diffwiki-core/services';

const services = createCoreServices({
  logger: createLibLogger('diffwiki', 'e2e'),
  forgeFactory: (remoteUrl) => myHostedGitHubAppForge(remoteUrl),
});

const identity = await services.user.resolveIdentity({ repoRoot });
const abilities = await services.user.evaluateAbilities(entry, { actor: identity.username });
const policies = await services.user.inspectRepositoryPolicies(entry);
const drafts = await services.drafts.list(entry.slug, { fetch: true });
```

#### `ConfigService` (`diffwiki-core/config`)

```ts
interface ConfigServiceDeps extends BaseServiceDeps {
  readonly resolveHome: () => string;
  readonly runner: CommandRunner;
}

const ConfigService: ServiceFactory<ConfigServiceDeps, ConfigServiceApi>;
function parseHomeConfig(raw: unknown): Config;
function assertMutableConfigKey(key: string): void;
function isValidContributionMode(value: unknown): value is ContributionMode;
function validateProjectConfig(config: ProjectConfig): ConfigValidationResult<ProjectConfig>;
```

#### `StoreService` (`diffwiki-core/store`)

```ts
interface StoreServiceDeps extends BaseServiceDeps {
  readonly resolveHome: () => string;
}

const StoreService: ServiceFactory<StoreServiceDeps, StoreServiceApi>;
const WIKI_REGISTRY_VERSION = 2 as const;
function resolveHomePaths(home?: string): DiffwikiHomePaths;
function parseWikiRegistry(raw: unknown): WikiRegistry;
```

#### `UserService` (`diffwiki-core/services`)

```ts
type UserIdentitySource = 'explicit' | 'config' | 'forge' | 'git' | 'os';

interface UserIdentity {
  readonly username: string;
  readonly email?: string;
  readonly teams?: readonly string[];
  readonly source: UserIdentitySource;
}

interface UserWikiAbilities extends ContributionAccessResult {
  readonly actor?: string;
  readonly canRead: boolean;
  readonly canWrite: boolean;
  readonly canPublish: boolean;
}

interface UserServiceApi {
  resolveIdentity(opts?: ResolveUserIdentityOptions): Promise<UserIdentity>;
  evaluateAccess(policy: ContributionsPolicy | undefined, opts: EvaluateContributionAccessOptions): ContributionAccessResult;
  evaluateAbilities(entry: Pick<WikiEntry, 'slug' | 'repoRoot' | 'source' | 'writable'>, opts?: EvaluateUserAbilitiesOptions): Promise<UserWikiAbilities>;
  assertCanWrite(entry: Pick<WikiEntry, 'slug' | 'repoRoot' | 'source' | 'writable'>, action: string, opts?: EvaluateUserAbilitiesOptions): Promise<UserWikiAbilities>;
  inspectRepositoryPolicies(entry: Pick<WikiEntry, 'slug' | 'repoRoot' | 'source'>, opts?: InspectRepositoryPoliciesOptions): Promise<Diagnostic[]>;
}
```

#### Container & Domain Services (`diffwiki-core/services`)

```ts
interface CoreServicesOptions {
  readonly resolveHome?: () => string;
  readonly runner?: CommandRunner;
  readonly forge?: ForgeAdapter;
  readonly forgeFactory?: (remoteUrl: string, runner: CommandRunner) => ForgeAdapter | null;
  readonly logger?: Logger;
  readonly config?: ConfigServiceApi;
  readonly store?: StoreServiceApi;
  readonly user?: UserServiceApi;
}

function createCoreServices(options?: CoreServicesOptions): CoreServices;
```

## Implementation

- Hosted `apps/wiki` deployments pass `coreServices` into `createApiApp({ coreServices, authMiddleware, resolveActor })` to route all HTTP API services through a single DI container.
- All services expose `.default` lazy singletons alongside `.create(overrides?)`.

## References

- [Core Overview](index.md)
- [`@diffwiki/tsutils` Architecture](../tsutils.md)
- [`app` (`apps/wiki`) Architecture](../app/index.md)
- Source: `libs/diffwiki-core/src/{config,store,services}/`
