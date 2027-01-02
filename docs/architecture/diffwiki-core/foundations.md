# `errors.ts`, `types.ts` & `logger.ts`: software architecture

## Overview

These shared foundation modules define the typed `DiffwikiError` hierarchy (`errors.ts`), domain data contracts (`types.ts`), and passive LogTape library loggers (`logger.ts`) shared across `config/`, `store/`, `services/`, and all domain modules in `diffwiki-core`.

## Requirement

### Functional

- Expose typed `DiffwikiError` subclasses for every operational failure mode so CLI exit handling and HTTP status mapping stay deterministic.
- Provide shared domain contracts (`Config`, `WikiEntry`, `WikiRegistry`, `Article`, `ProjectConfig`, `ContributionsPolicy`, `DraftSelector`, `PageRevisionSummary`) without runtime side effects.
- Provide passive scoped loggers (`getLogger`, `resolveLogLevel`) backed by `@diffwiki/tsutils/logx`.

### Non-Functional

- Passive logging: `diffwiki-core` never calls LogTape `configure()` — host apps (`apps/diffwiki`, `apps/wiki`) own log sinks and formatting (`text` or `jsonl`).

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  All["config/, store/, services/, and core domain modules"] --> Types["types.ts"]
  All --> Errors["errors.ts"]
  All --> Logger["logger.ts (@diffwiki/tsutils/logx)"]
```

### Interfaces and Contracts

```ts
import { getLogger, resolveLogLevel, WikiReadOnlyError } from 'diffwiki-core';

const level = resolveLogLevel(process.env);
const log = getLogger('wikis');
log.debug('checking write access', { level });
```

#### `logger.ts`

```ts
type DiffwikiLogLevel = 'debug' | 'info' | 'warning' | 'error';

function getLogger(scope: string): Logger;
function resolveLogLevel(env?: Record<string, string | undefined>): DiffwikiLogLevel;
```

#### `errors.ts` (Error Hierarchy)

All domain errors extend `DiffwikiError`:
- **Store & wikis:** `WikiExistsError`, `WikiNotFoundError`, `WikiAlreadyAddedError`, `WikiSourceNotFoundError`, `WikiReadOnlyError`, `NoDefaultWikiError`, `DirtyWikiCloneError`, `WorktreeNotAllowedError`, `LegacyMigrationRequiredError`, `HomeVersionTooNewError`.
- **Content & targets:** `ArticleNotFoundError`, `InvalidTargetError`, `InvalidExportSelectionError`.
- **Sync, drafts & forge:** `SyncNotLinkedError`, `SyncRemoteExistsError`, `SyncConflictError`, `DraftConflictError`, `AmbiguousDraftError`, `UnsupportedForgeError`, `ForgeUnavailableError`.

## Implementation

- `getLogger(scope)` delegates to `createLibLogger('diffwiki', scope)` from `@diffwiki/tsutils/logx`.

## References

- [Core Overview](index.md)
- [`@diffwiki/tsutils` Architecture](../tsutils.md)
- Source: `libs/diffwiki-core/src/{errors,types,logger}.ts`
