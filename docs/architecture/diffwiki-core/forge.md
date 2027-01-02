# `forge.ts`: software architecture

## Overview

`libs/diffwiki-core/src/forge.ts` defines the Git forge abstraction (`ForgeAdapter`), the GitHub implementation (`GitHubForge` backed by `gh`), Git URL parsing/normalization (`parseGitUrl`, `parseGitHubRemote`, `normalizeGitRemoteUrl`), and the injectable `CommandRunner` seam (`defaultCommandRunner`).

## Requirement

### Functional

- Parse HTTPS, SSH, and `<owner>/<repo>` GitHub/GitLab/generic Git URLs into normalized remote URLs and repo slugs.
- Abstract forge operations (`canPush`, `resolveDefaultUser`, `findOpenChangeRequest`, `listOpenChangeRequests`, `createChangeRequest`, `updateChangeRequest`, `squashMergeChangeRequest`, `closeChangeRequest`, `ensureFork`) behind `ForgeAdapter`.
- Throw typed `UnsupportedForgeError` or `ForgeUnavailableError` when a remote forge is unsupported or `gh` is unauthenticated.

### Non-Functional

- Extensibility: hosted services (such as Difflab GitHub App tokens) and tests inject custom `ForgeAdapter` implementations without shelling out to `gh`.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  Callers["wikis.ts, sync.ts, learning-pr.ts, publish.ts, services/user.ts, worktrees.ts, history.ts"] --> Forge["forge.ts"]
  Forge --> GH["GitHubForge (gh CLI / gh api)"]
  Forge --> Runner["@diffwiki/tsutils/server/processx (CommandRunner)"]
```

### Interfaces and Contracts

```ts
import { parseGitUrl, resolveForge, type ForgeAdapter } from 'diffwiki-core';

const parsed = parseGitUrl('difflab-io/diffwiki');
const forge: ForgeAdapter = resolveForge(parsed.cloneUrl);
if (await forge.canPush()) {
  const open = await forge.listOpenChangeRequests({ headPrefix: 'learning/', baseBranch: 'main' });
}
```

#### Core Types & Functions

```ts
type ForgeKind = 'github' | 'gitlab' | 'unknown';

type CommandRunner = (
  cmd: string,
  args: string[],
  opts?: { cwd?: string; env?: Record<string, string | undefined>; input?: string },
) => Promise<CommandOutput>;

interface ForgeAdapter {
  readonly kind: ForgeKind;
  readonly repoSlug: string;
  readonly remoteUrl: string;
  ensureAvailable(): Promise<void>;
  canPush(): Promise<boolean>;
  resolveDefaultUser(): Promise<string>;
  findOpenChangeRequest(opts: { headBranch: string; baseBranch: string }): Promise<ForgeChangeRequest | null>;
  listOpenChangeRequests(opts: { headPrefix?: string; baseBranch: string }): Promise<ForgeChangeRequestSummary[]>;
  createChangeRequest(opts: { headBranch: string; baseBranch: string; title: string; body: string }): Promise<ForgeChangeRequest>;
  updateChangeRequest(opts: { number: number; title?: string; body?: string }): Promise<void>;
  squashMergeChangeRequest(opts: { number: number }): Promise<void>;
  closeChangeRequest(opts: { number: number; deleteBranch?: boolean }): Promise<void>;
  ensureFork?(): Promise<{ remoteUrl: string; owner: string }>;
}

const defaultCommandRunner: CommandRunner;
class GitHubForge implements ForgeAdapter { /* ... */ }
function parseGitHubRemote(remoteUrl: string): ParsedGitHubRemote | undefined;
function parseGitUrl(raw: string, opts?: ParseGitUrlOptions): ParsedGitUrl;
function normalizeGitRemoteUrl(remoteUrl: string): string;
function resolveForge(remoteUrl: string, opts?: { runner?: CommandRunner }): ForgeAdapter;
function tryResolveForge(remoteUrl?: string, opts?: { runner?: CommandRunner }): ForgeAdapter | undefined;
```

## Implementation

- `GitHubForge.canPush()` probes `gh api repos/{owner}/{repo} --jq '.permissions.push'` and returns `false` on auth/network failure rather than throwing during read-only discovery.

## References

- [Core Overview](index.md)
- [`sync.ts`](sync.md)
- [`learning-pr.ts`](learning-pr.md)
- Source: `libs/diffwiki-core/src/forge.ts`
