# `wikis.ts`: software architecture

## Overview

`libs/diffwiki-core/src/wikis.ts` owns the lifecycle and discovery of remembered wikis: discovering wiki content roots inside Git repositories (`diffwiki.yaml` first, `docs/` fallback), resolving the active wiki for a working directory (`resolveCwdWiki`) and its Git branch/upstream status (`wikiGitStatus`), adding local or remote Git repositories, idempotent URL opening for the web UI, initializing single-path `diffwiki.yaml` repos, refreshing upstream updates and cached write permissions, safe unregistration / clone deletion, and write authorization checks.

## Requirement

### Functional

- Discover single-path `diffwiki.yaml` (`path` defaults to `.`) before falling back to `docs/`, throwing `WikiSourceNotFoundError` when neither exists, and resolve the registered wiki matching a working directory (`resolveCwdWiki`) plus local Git branch/upstream status (`wikiGitStatus`).
- Register local Git directories and remote Git URLs (`https://...` or `<owner>/<repo>`) into `~/.diffwiki/wikis.json`.
- Reject duplicate `<repoId>:<subPath>` registrations (`WikiAlreadyAddedError`) and user-created linked Git worktrees (`WorktreeNotAllowedError`).
- Combine live/cached forge push permissions with protected `origin/<defaultBranch>:diffwiki.yaml` contribution policy to compute `writable`.
- Enforce write guards (`assertWikiWritable`) before any article, draft, tag, editor, or push mutation.
- Unregister wikis without deleting disk files by default; delete only clean managed clones (`wikis/<slug>/repo`) when `deleteClone: true` is passed, never deleting user checkouts or `personal`.

### Non-Functional

- Safety: refuse `--delete-clone` when uncommitted or unpushed work exists unless `force: true` is explicitly passed.
- Predictability: default unauthenticated or unsupported remote forges to `writable: false` rather than failing mid-edit.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  Callers["CLI cmd/wiki.ts / apps/wiki WikiService / core modules"] --> Wikis["wikis.ts"]
  Wikis --> Registry["store/ (registry, computeWikiId, normalizeSubPath, paths)"]
  Wikis --> User["user.ts (UserService / evaluateContributionAccess)"]
  Wikis --> Forge["forge.ts"]
  Wikis --> Git["@diffwiki/tsutils/server/gitx"]
  Wikis --> Drafts["drafts/ (isManagedWorktreePath)"]
  Wikis --> Config["config/"]
```

### Data and Control Flow

```mermaid
flowchart LR
  Add["addWiki / openWikiByUrl"] --> Worktree{"User linked worktree?"}
  Worktree -->|"yes"| ErrWT["Throw WorktreeNotAllowedError"]
  Worktree -->|"no"| Discover["discoverWikiInRepo() + store/: computeWikiId()"]
  Discover --> Perm["forge.ts: canPush() + config/: readProtectedProjectConfig()"]
  Perm --> Policy["user.ts: evaluateContributionAccess()"]
  Policy --> Save["store/: registerWiki() + meta.ts: ensureWikiMeta()"]
```

### Interfaces and Contracts

```ts
import { addWiki, assertWikiWritable, checkWikiWritePolicy, openWikiByUrl, refreshWiki, removeWiki } from 'diffwiki-core';

const entry = await addWiki({ target: 'https://github.com/acme/eng-wiki', slug: 'eng' });
const access = await checkWikiWritePolicy(entry, { actor: 'alice' });
await assertWikiWritable(entry, 'edit article');
await refreshWiki('eng');
await removeWiki('eng', { deleteClone: false });
```

#### Core Types

```ts
interface AddWikiOptions {
  target: string;
  subPath?: string;
  slug?: string;
  title?: string;
  audience?: Audience;
  forge?: ForgeAdapter;
  runner?: CommandRunner;
}

interface RemoveWikiOptions {
  deleteClone?: boolean;
  force?: boolean;
  runner?: CommandRunner;
}

interface CheckWritableOptions {
  forge?: ForgeAdapter;
  runner?: CommandRunner;
  repoRoot?: string;
  actor?: string;
  actorTeams?: readonly string[];
}

interface DiscoveredWikiSource {
  repoRoot: string;
  contentPath: string;
  subPath: string;
  title?: string;
  config?: ProjectConfig;
  detectedVia: 'diffwiki.yaml' | 'docs' | 'subpath';
}

interface WikiGitStatus {
  branch?: string;
  ahead: number;
  behind: number;
  hasUpstream: boolean;
}
```

#### Public Functions

```ts
function listWikis(): Promise<WikiEntry[]>;
function findWiki(slug: string): Promise<WikiEntry | undefined>;
function findWikiById(id: string): Promise<WikiEntry | undefined>;
function findWikiByRemote(remoteUrl: string, subPath?: string): Promise<WikiEntry | undefined>;
function discoverWikiInRepo(repoRoot: string, requestedSubPath?: string, sourceLabel?: string): Promise<DiscoveredWikiSource>;
function resolveCwdWiki(cwd: string): Promise<WikiEntry | undefined>;
function wikiGitStatus(entry: WikiEntry): Promise<WikiGitStatus | undefined>;
function checkWikiWritable(source: WikiSource, opts?: CheckWritableOptions): Promise<boolean>;
function checkWikiWritePolicy(entry: WikiEntry, opts?: CheckWritableOptions): Promise<ContributionAccessResult>;
function assertWikiWritable(entry: WikiEntry, action: string, opts?: CheckWritableOptions): Promise<void>;
function addWiki(opts: AddWikiOptions): Promise<WikiEntry>;
function openWikiByUrl(opts: OpenWikiUrlOptions): Promise<OpenWikiUrlResult>;
function initWiki(opts: InitWikiOptions): Promise<WikiEntry>;
function refreshWiki(slug?: string, opts?: RefreshWikiOptions): Promise<WikiEntry[]>;
function removeWiki(slug: string, opts?: RemoveWikiOptions): Promise<WikiEntry>;
function resolveDefaultWiki(explicitSlug?: string): Promise<WikiEntry>;
```

## Implementation

- Internal Diffwiki worktrees (`isManagedWorktreePath`) bypass the user-worktree guard so `drafts/` can operate inside `wikis/<slug>/worktrees/`.
- `resolveDefaultWiki()` falls back in order: explicit slug → current working directory wiki (`resolveCwdWiki`) → `config.defaultWiki` → throws `NoDefaultWikiError`.

## References

- [Core Overview](index.md)
- [`store/`](store.md)
- [`config/`](config.md)
- [`user.ts`](user.md)
- Source: `libs/diffwiki-core/src/wikis.ts`
