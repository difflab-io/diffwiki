# `services/`: software architecture

## Overview

`libs/diffwiki-core/src/services/` (exported as `diffwiki-core/services`) composes Diffwiki's DI-friendly domain services built with `defineService()` from `@diffwiki/tsutils/service` on top of [`config/`](config.md) (`ConfigService`) and [`store/`](store.md) (`StoreService`):

- `UserService` (`user.ts`) — Git/forge user identity resolution, wiki read/write/publish abilities, and repository branch-protection / `CODEOWNERS` policy inspection (replacing the former ad-hoc governance module and preparing for hosted `AuthService` integrations).
- `ArticleService` (`article.ts`) — article tree discovery, Markdown/frontmatter reading, directory article CRUD, and tag updates (kept strictly separate from `StoreService`).
- `MetaService` (`meta.ts`) — colocated `.meta/` initialization, reindexing, learning record creation, and deprecation (kept strictly separate from `StoreService`).
- `CoreWikiService` (`wiki.ts`), `HistoryService` (`history.ts`), `CoreDraftService` (`draft.ts`), `PublishService` (`publish.ts`), and `SyncService` (`sync.ts`).
- `createCoreServices(options?)` (`index.ts`) — single DI composition root wiring all services with shared `resolveHome`, `runner`, `forge`, `forgeFactory`, and LogTape `logger`.

## Requirement

### Functional

- Construct isolated or shared service graphs via `createCoreServices(options?)` with injectable `resolveHome`, `runner`, `forge`, `forgeFactory`, `logger`, or custom `config`/`store`/`user`/`articles`/`meta` implementations.
- Keep `StoreService` strictly limited to store layout, bootstrap, registry, and migrations while `ArticleService` and `MetaService` own content and provenance file parsing.
- Resolve Git/forge user identities (`resolveIdentity`), evaluate wiki abilities (`evaluateAbilities`, `assertCanWrite`), and inspect repository branch-protection / `CODEOWNERS` policies (`inspectRepositoryPolicies`) through `UserService`.
- Emit structured LogTape debug events across service boundaries for JSONL E2E verification (`createJsonlSink` / `DIFFWIKI_LOG_FORMAT=jsonl`).

### Non-Functional

- Pluggability: CLI (`apps/diffwiki`), local web UI (`apps/wiki`), and hosted Difflab mount the same service interfaces while swapping auth/forge/storage implementations without changing route or command code.
- Testability: every service exposes `.default` lazy singletons alongside `.create(overrides?)` for deterministic unit and integration tests.

## Design

### Components and Responsibilities

```mermaid
flowchart TD
  Container["createCoreServices(options)"] --> Config["ConfigService (config/)"]
  Container --> Store["StoreService (store/)"]
  Container --> User["UserService (services/user.ts)"]
  Container --> Articles["ArticleService (services/article.ts)"]
  Container --> Meta["MetaService (services/meta.ts)"]
  Container --> Wiki["CoreWikiService (services/wiki.ts)"]
  Container --> History["HistoryService (services/history.ts)"]
  Container --> Draft["CoreDraftService (services/draft.ts)"]
  Container --> Publish["PublishService (services/publish.ts)"]
  Container --> Sync["SyncService (services/sync.ts)"]

  Store --> Config
  User --> Config
  Wiki --> User
  Draft --> User
  Publish --> User
  Sync --> User

  User --> Gitx["@diffwiki/tsutils/server/gitx"]
  Container --> TsService["@diffwiki/tsutils/service (defineService)"]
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
import { createLibLogger } from '@diffwiki/tsutils/logx';
import { createCoreServices } from 'diffwiki-core/services';

const services = createCoreServices({
  logger: createLibLogger('diffwiki', 'e2e'),
  forgeFactory: (remoteUrl) => myHostedGitHubAppForge(remoteUrl),
});

const identity = await services.user.resolveIdentity({ repoRoot });
const abilities = await services.user.evaluateAbilities(entry, { actor: identity.username });
const policies = await services.user.inspectRepositoryPolicies(entry);
const tree = await services.articles.listTree(entry.slug);
const drafts = await services.drafts.list(entry.slug, { fetch: true });
```

#### `UserService` (`services/user.ts`)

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

function evaluateContributionAccess(
  policy: ContributionsPolicy | undefined,
  opts: EvaluateContributionAccessOptions,
): ContributionAccessResult;

interface UserServiceApi {
  resolveIdentity(opts?: ResolveUserIdentityOptions): Promise<UserIdentity>;
  evaluateAccess(policy: ContributionsPolicy | undefined, opts: EvaluateContributionAccessOptions): ContributionAccessResult;
  evaluateAbilities(entry: Pick<WikiEntry, 'slug' | 'repoRoot' | 'source' | 'writable'>, opts?: EvaluateUserAbilitiesOptions): Promise<UserWikiAbilities>;
  assertCanWrite(entry: Pick<WikiEntry, 'slug' | 'repoRoot' | 'source' | 'writable'>, action: string, opts?: EvaluateUserAbilitiesOptions): Promise<UserWikiAbilities>;
  inspectRepositoryPolicies(entry: Pick<WikiEntry, 'slug' | 'repoRoot' | 'source'>, opts?: InspectRepositoryPoliciesOptions): Promise<Diagnostic[]>;
}
```

#### `ArticleService` & `MetaService` (`services/article.ts`, `services/meta.ts`)

```ts
interface ArticleServiceApi {
  buildTree(relPaths: string[]): ArticleNode[];
  listTree(wiki: string, prefix?: string): Promise<ArticleNode[]>;
  read(wiki: string, slug: string): Promise<ArticleContent>;
  wikiMeta(wikiDirPath: string): Promise<{ title?: string; audience?: Audience; status?: PublishStatus }>;
  create(opts: { target: string; body?: string; tags?: string[]; audience?: Audience; status?: PublishStatus }): Promise<Article>;
  update(target: string, updates: ArticleUpdates): Promise<Article>;
  updateBody(target: string, body: string): Promise<Article>;
  setMeta(target: string, patch: Partial<ArticleUpdates>): Promise<Article>;
  addTags(target: string, tags: string[]): Promise<Article>;
  removeTags(target: string, tags: string[]): Promise<Article>;
  setTags(target: string, tags: string[]): Promise<Article>;
  remove(target: string): Promise<string>;
}

interface MetaServiceApi {
  ensureWikiMeta(entry: Pick<WikiEntry, 'slug' | 'path' | 'writable'>): Promise<string>;
  ensureArticleMeta(entry: Pick<WikiEntry, 'slug' | 'path' | 'writable'>, articlePath: string): Promise<string>;
  init(entries: Pick<WikiEntry, 'slug' | 'path' | 'writable'>[]): Promise<MetaResult>;
  reindex(wikiOrEntries?: string | Pick<WikiEntry, 'slug' | 'path' | 'writable'>[]): Promise<MetaResult>;
  createRecord(
    entry: Pick<WikiEntry, 'slug' | 'path' | 'writable'>,
    target: string | undefined,
    kind: string,
    content: string,
    opts?: CreateMetaRecordOptions,
  ): Promise<MetaRecordResult>;
  deprecateRecord(
    entry: Pick<WikiEntry, 'slug' | 'path' | 'writable'>,
    recordRelPath: string,
    opts?: DeprecateMetaOptions,
  ): Promise<MetaRecordResult>;
}
```

#### Container (`services/index.ts`)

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
  readonly articles?: ArticleServiceApi;
  readonly meta?: MetaServiceApi;
}

interface CoreServices {
  readonly config: ConfigServiceApi;
  readonly store: StoreServiceApi;
  readonly user: UserServiceApi;
  readonly articles: ArticleServiceApi;
  readonly meta: MetaServiceApi;
  readonly wikis: CoreWikiServiceApi;
  readonly history: HistoryServiceApi;
  readonly drafts: CoreDraftServiceApi;
  readonly publish: PublishServiceApi;
  readonly sync: SyncServiceApi;
}

function createCoreServices(options?: CoreServicesOptions): CoreServices;
```

## Implementation

- Hosted `apps/wiki` deployments pass `coreServices` into `createApiApp({ coreServices, authMiddleware, resolveActor })` to route all HTTP API services through a single DI container.
- All services expose `.default` lazy singletons alongside `.create(overrides?)`.

## References

- [Core Overview](index.md)
- [`config/`](config.md)
- [`store/`](store.md)
- [`@diffwiki/tsutils` Architecture](../tsutils.md)
- [`app` (`apps/wiki`) Architecture](../app/index.md)
- Source: `libs/diffwiki-core/src/services/`
