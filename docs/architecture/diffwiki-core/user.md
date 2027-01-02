# `user.ts`: software architecture

## Overview

`libs/diffwiki-core/src/user.ts` provides `UserService` (built with `defineService()` from `@diffwiki/tsutils/service`) and `evaluateContributionAccess()`. It is the boundary for Git/forge user identity resolution, wiki read/write/publish abilities against protected `origin/<base>:diffwiki.yaml` contribution policies, and repository branch-protection / `CODEOWNERS` policy inspection — designed so hosted deployments (such as Difflab) can swap in an `AuthService` implementation without changing CLI or web routes.

## Requirement

### Functional

- Resolve user identity (`resolveIdentity`) in deterministic precedence order: explicit username → `config.json` `syncUser` → authenticated forge login → local Git `user.name`/`user.email` → OS username.
- Evaluate pure contribution access rules (`evaluateContributionAccess`) for `contributors-only`, `fork-pr`, and `read-only` modes with optional `@user`/`@org/team` allowlists.
- Compute wiki abilities (`evaluateAbilities`, `assertCanWrite`) combining cached or live forge push permission with protected `origin/<base>:diffwiki.yaml` policy, throwing `WikiReadOnlyError` when writes are denied.
- Inspect remote repository branch-protection rulesets (`main` and `learning/*`) and `.github/CODEOWNERS` compatibility (`inspectRepositoryPolicies`) independently of local `diffwiki doctor`.

### Non-Functional

- Pluggability: inject custom `config`, `runner`, `forgeFactory`, and LogTape `logger` via `UserService.create(overrides)` or `createCoreServices({ user })`.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  Callers["createCoreServices(), wikis.ts, apps/wiki, hosted Difflab"] --> User["user.ts (UserService + evaluateContributionAccess)"]
  User --> Config["config/ (ConfigService)"]
  User --> Forge["forge.ts (ForgeAdapter)"]
  User --> Gitx["@diffwiki/tsutils/server/gitx (readLocalGitUserProfile)"]
  User --> TsService["@diffwiki/tsutils/service (defineService)"]
```

### Interfaces and Contracts

```ts
import { evaluateContributionAccess, UserService } from 'diffwiki-core';

const user = UserService.create({ forgeFactory: (url) => myHostedForge(url) });
const identity = await user.resolveIdentity({ repoRoot });
const abilities = await user.evaluateAbilities(entry, { actor: identity.username });
await user.assertCanWrite(entry, 'edit draft', { actor: identity.username });
const policyDiagnostics = await user.inspectRepositoryPolicies(entry);
const directCheck = evaluateContributionAccess(policy, { canPush: true, actor: 'alice' });
```

#### Core Types & Service API

```ts
type UserIdentitySource = 'explicit' | 'config' | 'forge' | 'git' | 'os';

interface UserIdentity {
  readonly username: string;
  readonly email?: string;
  readonly teams?: readonly string[];
  readonly source: UserIdentitySource;
}

interface EvaluateContributionAccessOptions {
  readonly canPush: boolean;
  readonly actor?: string;
  readonly actorTeams?: string[];
}

interface UserWikiAbilities extends ContributionAccessResult {
  readonly actor?: string;
  readonly canRead: boolean;
  readonly canWrite: boolean;
  readonly canPublish: boolean;
}

interface UserServiceDeps extends BaseServiceDeps {
  readonly config: ConfigServiceApi;
  readonly runner: CommandRunner;
  readonly forgeFactory: (remoteUrl: string, runner: CommandRunner) => ForgeAdapter | null;
}

interface UserServiceApi {
  resolveIdentity(opts?: ResolveUserIdentityOptions): Promise<UserIdentity>;
  evaluateAccess(
    policy: ContributionsPolicy | undefined,
    opts: EvaluateContributionAccessOptions,
  ): ContributionAccessResult;
  evaluateAbilities(
    entry: Pick<WikiEntry, 'slug' | 'repoRoot' | 'source' | 'writable'>,
    opts?: EvaluateUserAbilitiesOptions,
  ): Promise<UserWikiAbilities>;
  assertCanWrite(
    entry: Pick<WikiEntry, 'slug' | 'repoRoot' | 'source' | 'writable'>,
    action: string,
    opts?: EvaluateUserAbilitiesOptions,
  ): Promise<UserWikiAbilities>;
  inspectRepositoryPolicies(
    entry: Pick<WikiEntry, 'slug' | 'repoRoot' | 'source'>,
    opts?: InspectRepositoryPoliciesOptions,
  ): Promise<Diagnostic[]>;
}

const UserService: ServiceFactory<UserServiceDeps, UserServiceApi>;
function evaluateContributionAccess(
  policy: ContributionsPolicy | undefined,
  opts: EvaluateContributionAccessOptions,
): ContributionAccessResult;
```

## Implementation

- Emits structured debug events (`user.identity.resolved`, `user.abilities.evaluated`, `user.policies.inspected`) via the injected LogTape logger for JSONL E2E verification.
- Reads protected contribution policies exclusively from `origin/<defaultBranch>:diffwiki.yaml` via `ConfigService.readProtectedProjectConfig()` so unmerged branches cannot relax write restrictions.

## References

- [Core Overview](index.md)
- [`config/`](config.md)
- [`wikis.ts`](wikis.md)
- [`doctor.ts`](doctor.md)
- Source: `libs/diffwiki-core/src/user.ts`
