# `diffwiki-core` — Wikis, Storage, Policy & Migrations: software architecture

## Overview

This subsystem owns local Diffwiki home management (`~/.diffwiki`), `config.json` and `wikis.json` (schema v2) persistence, chained SemVer home migrations, Git wiki discovery, protected `origin/<defaultBranch>:diffwiki.yaml` contribution policy evaluation, standalone remote repository governance inspection, directory-based article CRUD, and local `doctor()` health checks.

## Requirement

### Functional

- Bootstrap `~/.diffwiki` safely and block normal operations with typed migration or version errors when home state does not match the running CLI.
- Chain SemVer migrations (`0.0.0 -> 0.24.0 -> 0.27.0`) atomically with dry-run previews, SHA-256 copy verification, and rollback on conflict.
- Discover local or remote Git wikis (`diffwiki.yaml` first, `docs/` fallback), compute stable `<repoId>:<subPath>` identities, and reject user-created linked worktrees.
- Authorize all writes by combining remote forge push access with the optional `contributions` allowlist read strictly from `origin/<defaultBranch>:diffwiki.yaml`.
- Store every article as `<slug>/index.md` (or `index.mdx`) with seeded `<slug>/.meta/META.md`, keeping `.meta/` intact when `removeArticle()` deletes `index.md`.
- Keep `doctor()` strictly scoped to local Diffwiki home health while exposing remote Ruleset/`CODEOWNERS` checks separately through `inspectRepoGovernance()`.

### Non-Functional

- Security: never trust `diffwiki.yaml` from unmerged branches or dirty working trees when remote `origin/<defaultBranch>` exists.
- Safety: `removeWiki()` unregisters by default; `--delete-clone` deletes only managed `wikis/<slug>/repo`, blocks dirty/unpushed clones without `--force`, and never deletes user checkouts or `personal`.
- Durability: retain legacy v1 directories and pre-0.27.0 `wikis/<slug>/meta/` archives untouched on disk after migration.

## Design

### Components and Responsibilities

```mermaid
flowchart TD
  Wikis["wikis.ts<br/>add/init/open/refresh/remove/checkWritable"] --> Repo["repo.ts<br/>discoverWikiInRepo, computeWikiId"]
  Wikis --> Registry["registry.ts<br/>wikis.json v2 CRUD"]
  Wikis --> Project["project.ts<br/>readProtectedProjectConfig, evaluateContributionAccess"]
  Wikis --> Forge["forge.ts<br/>canPush, parseGitUrl"]
  Wikis --> Git["git.ts<br/>cloneRepo, pullFastForward, isLinkedWorktree"]
  Wikis --> Worktrees["worktrees.ts<br/>isManagedWorktreePath"]

  Articles["articles.ts<br/>create/update/remove/tags"] --> Wikis
  Articles --> Frontmatter["frontmatter.ts"]
  Articles --> Meta["meta.ts<br/>ensureArticleMeta"]

  Registry --> Migrate["migrate.ts<br/>assertHomeCurrent, runMigrations"]
  Migrate --> M1["migrations/first-class-wikis.ts (0.0.0 -> 0.24.0)"]
  Migrate --> M2["migrations/article-dirs-and-colocated-meta.ts (0.24.0 -> 0.27.0)"]
  Home["home.ts"] --> Config["config.ts"]
  Home --> Migrate

  Doctor["doctor.ts (local health only)"] --> Config
  Doctor --> Migrate
  Doctor --> Registry
  Doctor --> Templates["templates.ts"]

  Gov["governance.ts (remote repo check)"] --> Project
  Gov --> Forge
```

- `home.ts`, `config.ts`, `paths.ts`: resolve `DIFFWIKI_HOME` paths and persist `config.json` atomically.
- `migrate.ts`, `migrations/*`: detect home schema state, enforce startup `assertHomeCurrent()`, and run ordered migrations.
- `repo.ts`, `registry.ts`, `wikis.ts`: discover `diffwiki.yaml` or `docs/`, compute `<repoId>:<subPath>`, probe write access, manage `wikis.json`, and handle safe clone removal.
- `project.ts`: parse `diffwiki.yaml` (`path`, `title`, `site`, `context`, `contributions`, `learning`), read protected `origin/<defaultBranch>:diffwiki.yaml` via `git show`, and evaluate `contributions.mode` (`contributors-only`, `fork-pr`, `read-only`).
- `governance.ts`: inspect protected `diffwiki.yaml`, `.github/CODEOWNERS`, and GitHub Ruleset alignment (`main`, `learning/**`, `user/**`) independently of `doctor()`.
- `articles.ts`: directory-backed article creation, body/frontmatter updates, tag operations, and non-destructive `index.md` removal.
- `doctor.ts`: local-only diagnostics covering home dir, home version, `wikis.json`, local wiki paths, `defaultWiki`, bundled templates, and caller-supplied local checks.

### Data and Control Flow

```mermaid
flowchart LR
  Call["addWiki / refreshWiki / assertWikiWritable"] --> Discover["discoverWikiInRepo()"]
  Discover --> Perm["ForgeAdapter.canPush()"]
  Perm --> Protected["readProtectedProjectConfig(origin/<defaultBranch>)"]
  Protected --> Eval["evaluateContributionAccess(policy, { canPush, actor, actorTeams })"]
  Eval -->|"allowed"| Writable["writable: true"]
  Eval -->|"denied"| ReadOnly["writable: false (writes throw WikiReadOnlyError)"]
```

```text
~/.diffwiki/
├── config.json                           # version (0.27.0), appliedMigrations, defaultWiki, defaultSearch, editor, syncUser
├── wikis.json                            # schema v2 registry of WikiEntry records
├── templates/                            # seeded & user-overridden article + meta templates
└── wikis/<slug>/
    ├── repo/                             # managed clone (when managed: true)
    │   ├── diffwiki.yaml
    │   ├── .gitignore                    # ignores **/.meta/local/ and **/.meta/attachments/
    │   ├── .meta/                        # wiki-wide provenance
    │   └── <article-slug>/
    │       ├── index.md                  # or index.mdx
    │       └── .meta/                    # article provenance (records/, artifacts/, local/, attachments/)
    ├── worktrees/<branch-slug>/          # managed linked worktrees for learning/* and non-default branches
    └── meta/                             # retained read-only pre-0.27.0 archive (if migrated)
```

### Interfaces and Contracts

#### Usage & Core Types

```ts
import {
  addWiki,
  assertHomeCurrent,
  checkWikiWritePolicy,
  inspectRepoGovernance,
  runMigrations,
  type WikiEntry,
} from 'diffwiki-core';

const status = await assertHomeCurrent();
if (status.state === 'migration-required') {
  await runMigrations();
}

const entry: WikiEntry = await addWiki({ target: 'https://github.com/acme/eng-wiki', slug: 'eng' });
const access = await checkWikiWritePolicy(entry, { actor: 'alice', actorTeams: ['@acme/core'] });
const governance = await inspectRepoGovernance(entry);
```

```ts
interface WikiEntry {
  id: string; // "<repoId>:<subPath>"
  slug: string; // URL-safe wiki slug
  title?: string;
  source: { kind: 'local' | 'remote'; remoteUrl?: string; forge?: 'github' | 'gitlab' | 'unknown'; defaultBranch?: string };
  path: string; // content root on disk
  repoRoot: string; // Git repository toplevel
  subPath: string; // '.' or relative monorepo subdir
  managed: boolean; // true for ~/.diffwiki/wikis/<slug>/repo clones
  writable: boolean;
  audience?: 'public' | 'private' | 'system';
  createdAt: string;
}

interface ContributionAccessResult {
  allowed: boolean;
  mode: 'contributors-only' | 'fork-pr' | 'read-only';
  requiresFork: boolean;
  reason?: string;
}
```

#### `wikis.ts`, `repo.ts`, `registry.ts`

| Export | Signature | Runtime | Usage |
| --- | --- | --- | --- |
| `discoverWikiInRepo` | `(repoRoot: string, subPath?: string) => Promise<DiscoveredWikiSource>` | Node | Resolve `diffwiki.yaml` first, then `docs/`, or throw `WikiSourceNotFoundError` |
| `addWiki` | `(opts: AddWikiOptions) => Promise<WikiEntry>` | Node | Register a local path or clone/register a remote Git URL |
| `openWikiByUrl` | `(opts: OpenWikiUrlOptions) => Promise<OpenWikiUrlResult>` | Node | Idempotent URL open used by web `/open` and `/<host>/<owner>/<repo>` routes |
| `initWiki` | `(opts: InitWikiOptions) => Promise<WikiEntry>` | Node | Write single-path `diffwiki.yaml`, seed content dir, and register wiki |
| `refreshWiki` | `(slug?: string, opts?: RefreshWikiOptions) => Promise<WikiEntry[]>` | Node | Fast-forward remote default branch and re-probe cached `writable` status |
| `removeWiki` | `(slug: string, opts?: RemoveWikiOptions) => Promise<WikiEntry>` | Node | Unregister wiki; optionally delete clean managed clone with `deleteClone: true` |
| `checkWikiWritePolicy` | `(entry: WikiEntry, opts?: CheckWritableOptions) => Promise<ContributionAccessResult>` | Node | Evaluate combined forge push access and protected `diffwiki.yaml` policy |
| `assertWikiWritable` | `(entry: WikiEntry, action: string, opts?: CheckWritableOptions) => Promise<void>` | Node | Guard write paths; throws `WikiReadOnlyError` when denied |

#### `project.ts`, `governance.ts`, `migrate.ts`, `articles.ts`, `doctor.ts`

| Export | Signature | Runtime | Usage |
| --- | --- | --- | --- |
| `readProtectedProjectConfig` | `(repoRoot: string, opts?: ReadProtectedConfigOptions) => Promise<ProjectConfig \| undefined>` | Node | Read `diffwiki.yaml` strictly from `origin/<baseBranch>` via `git show` |
| `evaluateContributionAccess` | `(policy: ContributionsPolicy \| undefined, opts: EvaluateContributionAccessOptions) => ContributionAccessResult` | Node | Pure policy decision (`allowed`, `mode`, `requiresFork`, `reason`) |
| `inspectRepoGovernance` | `(entry: Pick<WikiEntry, 'slug' \| 'repoRoot' \| 'source'>, opts?: InspectRepoGovernanceOptions) => Promise<Diagnostic[]>` | Node | Inspect `origin/main:diffwiki.yaml`, `CODEOWNERS`, and GitHub Ruleset rules |
| `assertHomeCurrent` | `(opts?: DetectHomeVersionOptions) => Promise<HomeVersionStatus>` | Node | Startup guard rejecting unmigrated or too-new homes |
| `runMigrations` | `(opts?: RunMigrationsOptions) => Promise<MigrationRunResult>` | Node | Execute pending `MIGRATIONS` in ascending `toVersion` order |
| `createArticle` | `(opts: { target: string; body?: string; tags?: string[]; audience?: Audience; status?: PublishStatus }) => Promise<Article>` | Node | Create `<slug>/index.md` and seed `<slug>/.meta/META.md` |
| `removeArticle` | `(target: string) => Promise<string>` | Node | Delete `<slug>/index.md` while keeping `<slug>/.meta/` intact |
| `doctor` | `(opts?: DoctorOptions) => Promise<Diagnostic[]>` | Node | Run local-only home, migration, registry, path, and template diagnostics |

## Implementation

### Error Contracts

| Error class | Thrown when |
| --- | --- |
| `WikiNotFoundError` | Slug is not registered in `wikis.json` |
| `WikiAlreadyAddedError` | Same `<repoId>:<subPath>` is already registered |
| `WikiSourceNotFoundError` | Target repo has neither `diffwiki.yaml` nor `docs/` |
| `WikiReadOnlyError` | Write targets a read-only or policy-denied wiki |
| `WorktreeNotAllowedError` | User attempts to register an external linked Git worktree |
| `LegacyMigrationRequiredError` | Home version lags behind running CLI migrations |
| `HomeVersionTooNewError` | Home version is newer than running CLI |
| `DirtyWikiCloneError` | `--delete-clone` targets a dirty or unpushed managed clone without `--force` |

## References

- [Core Overview](README.md)
- [User Guide: Wikis, Discovery & Policy](../../user-guide/wikis.md)
- Source: `libs/diffwiki-core/src/{wikis,repo,registry,project,governance,migrate,articles,doctor}.ts`
