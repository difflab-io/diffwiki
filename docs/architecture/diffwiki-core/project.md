# `project.ts`: software architecture

## Overview

`libs/diffwiki-core/src/project.ts` parses and updates `diffwiki.yaml` (`title`, `path`, `site`, `context`, `contributions`, `learning`), reads protected contribution policies strictly from `origin/<defaultBranch>:diffwiki.yaml`, and evaluates write authorization rules.

## Requirement

### Functional

- Parse `diffwiki.yaml` into a typed `ProjectConfig`, defaulting `path` to `.`.
- Read protected `diffwiki.yaml` strictly from `refs/remotes/origin/<baseBranch>` via `git show` whenever a remote base ref exists, falling back to working-tree `diffwiki.yaml` only for local-only repositories.
- Evaluate `contributions.mode` (`contributors-only`, `fork-pr`, `read-only`) and `contributions.contributors` (individual handles and `@org/team` entries).
- Read and update `context.wikis` recall preferences and `site` metadata.

### Non-Functional

- Security: an unmerged branch or dirty working tree can never loosen `contributions` or `learning` policy when `origin/<baseBranch>` exists.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  Wikis["wikis.ts"] --> Project["project.ts"]
  User["services/user.ts (UserService)"] --> Project
  LPR["learning-pr.ts"] --> Project
  Pub["publish.ts"] --> Project
  Site["site.ts"] --> Project
  Repo["repo.ts"] --> Project

  Project --> Git["@diffwiki/tsutils/server/gitx"]
  Project --> Forge["forge.ts (CommandRunner)"]
  Project --> Migrate["store/ (resolveTargetVersion)"]
```

### Data and Control Flow

```mermaid
flowchart TD
  Read["readProtectedProjectConfig(repoRoot)"] --> HasOrigin{"origin/<baseBranch> exists?"}
  HasOrigin -->|"yes"| Show["git show origin/<baseBranch>:diffwiki.yaml"]
  HasOrigin -->|"no (local-only)"| Disk["fs.readFile(diffwiki.yaml)"]
  Show --> Eval["evaluateContributionAccess(policy, { canPush, actor, actorTeams })"]
  Disk --> Eval
  Eval --> Mode{"contributions.mode"}
  Mode -->|"read-only"| Deny["allowed: false"]
  Mode -->|"contributors-only"| CheckPush["Require canPush && allowlist match"]
  Mode -->|"fork-pr"| CheckFork["Allow direct push or requiresFork: true"]
```

### Interfaces and Contracts

```ts
import { evaluateContributionAccess, readProtectedProjectConfig, setContextWikis } from 'diffwiki-core';

const cfg = await readProtectedProjectConfig('/path/to/repo');
const decision = evaluateContributionAccess(cfg?.contributions, {
  canPush: true,
  actor: 'alice',
  actorTeams: ['@acme/core'],
});
await setContextWikis('/path/to/repo', ['eng', 'personal']);
```

#### Core Types

```ts
type ContributionMode = 'contributors-only' | 'fork-pr' | 'read-only';

interface ContributionsPolicy {
  mode: ContributionMode;
  contributors?: string[];
  allowForkPrs?: boolean;
}

interface LearningPolicy {
  branchPrefix?: string;
  topics?: Record<string, string[]>;
}

interface ContributionAccessResult {
  allowed: boolean;
  mode: ContributionMode;
  requiresFork: boolean;
  reason?: string;
}
```

#### Public Functions

```ts
const PROJECT_CONFIG_FILE = 'diffwiki.yaml';

function readProjectConfig(dir: string): Promise<ProjectConfig | undefined>;
function readProtectedProjectConfig(repoRoot: string, opts?: ReadProtectedConfigOptions): Promise<ProjectConfig | undefined>;
function evaluateContributionAccess(policy: ContributionsPolicy | undefined, opts: EvaluateContributionAccessOptions): ContributionAccessResult;
function readContext(dir: string): Promise<ProjectContext | undefined>;
function readContextWikis(dir: string): Promise<string[]>;
function setContextWikis(dir: string, wikis: string[]): Promise<void>;
function resolveProjectWiki(dir?: string): Promise<WikiEntry | undefined>;
function readSiteConfig(dir?: string): Promise<SiteConfig>;
function seedProjectHome(dir: string, opts?: { title?: string }): Promise<void>;
```

## Implementation

- Contributor matching strips leading `@` and compares case-insensitively against both `actor` and `actorTeams`.
- `setContextWikis()` uses `yaml`'s `parseDocument` so comments and unrelated keys in `diffwiki.yaml` remain preserved.

## References

- [Core Overview](index.md)
- [`UserService` (`services.md`)](services.md)
- [User Guide: Wikis, Discovery & Policy](../../user-guide/wikis.md)
- Source: `libs/diffwiki-core/src/project.ts`
