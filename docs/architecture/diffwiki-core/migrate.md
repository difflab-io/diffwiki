# `migrate.ts` & `migrations/*`: software architecture

## Overview

`libs/diffwiki-core/src/migrate.ts` and `libs/diffwiki-core/src/migrations/` own home schema detection (`detectHomeVersionStatus`), startup safety guarding (`assertHomeCurrent`), and deterministic SemVer-ordered migrations (`first-class-wikis` `0.0.0 -> 0.24.0`, `article-dirs-and-colocated-meta` `0.24.0 -> 0.27.0`) built on `@diffwiki/tsutils/migrations`.

## Requirement

### Functional

- Detect whether `~/.diffwiki` is `fresh`, `current`, `migration-required`, or `too-new` relative to the running CLI version.
- Block normal operations with `LegacyMigrationRequiredError` or `HomeVersionTooNewError` until migrated or upgraded.
- Support `--dry-run` previews and execute pending migrations in ascending `toVersion` order.
- Verify copied files with byte counts and SHA-256 checksums, roll back newly created targets on conflict/failure, and retain legacy directories intact on disk.

### Non-Functional

- Safety: skip read-only wikis with warnings during `article-dirs-and-colocated-meta` rather than mutating non-writable clones.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  Registry["registry.ts"] --> Migrate["migrate.ts"]
  Doctor["doctor.ts"] --> Migrate
  Home["home.ts"] --> Migrate
  CLI["apps/diffwiki runtime.ts / cmd/migrate.ts"] --> Migrate
  App["apps/wiki HealthService"] --> Migrate

  Migrate --> M1["migrations/first-class-wikis.ts (0.0.0 -> 0.24.0)"]
  Migrate --> M2["migrations/article-dirs-and-colocated-meta.ts (0.24.0 -> 0.27.0)"]
  Migrate --> TsMig["@diffwiki/tsutils/migrations + server/fsx"]
  Migrate --> Config["config.ts"]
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

```ts
import { assertHomeCurrent, detectHomeVersionStatus, runMigrations } from 'diffwiki-core';

const status = await detectHomeVersionStatus();
if (status.state === 'migration-required') {
  const preview = await runMigrations({ dryRun: true });
  const applied = await runMigrations();
}
await assertHomeCurrent();
```

#### Core Types & Functions

```ts
interface HomeVersionStatus {
  state: 'fresh' | 'current' | 'migration-required' | 'too-new';
  detectedVersion?: string;
  targetVersion: string;
  pendingMigrations: string[];
  legacySignals: string[];
}

const CORE_VERSION: string;
const MIGRATIONS: Migration[];

function resolveTargetVersion(cliVersion?: string): string;
function detectHomeVersionStatus(opts?: DetectHomeVersionOptions): Promise<HomeVersionStatus>;
function assertHomeCurrent(opts?: DetectHomeVersionOptions): Promise<HomeVersionStatus>;
function runMigrations(opts?: RunMigrationsOptions): Promise<MigrationRunResult>;
```

## Implementation

- `first-class-wikis` consolidates legacy global collections into `~/.diffwiki/wikis/personal/repo/<topic>/`, preserving Git history, branches, drafts, and uncommitted edits.
- `article-dirs-and-colocated-meta` converts flat `<slug>.md`/`.mdx` leaves to `<slug>/index.md`/`.mdx`, rewrites relative links outside frontmatter/fences, copies legacy `wikis/<slug>/meta/` into colocated `.meta/`, and appends `SYNC_GITIGNORE_ENTRIES`.

## References

- [Core Overview](index.md)
- [User Guide: Wikis, Discovery & Policy](../../user-guide/wikis.md)
- Source: `libs/diffwiki-core/src/migrate.ts`, `libs/diffwiki-core/src/migrations/`
