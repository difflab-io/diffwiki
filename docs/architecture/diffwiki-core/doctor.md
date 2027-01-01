# `doctor.ts`: software architecture

## Overview

`libs/diffwiki-core/src/doctor.ts` runs local-only Diffwiki home and installation diagnostics: checking `~/.diffwiki`, home version and pending migrations, `wikis.json`, local wiki directory paths, `defaultWiki`, bundled template drift, and caller-supplied runtime diagnostics (search health, UI server, CLI shims).

Non-goal: remote repository branch-protection and ownership checks live in [`UserService`](services.md) (`inspectRepositoryPolicies`) and are never executed by `doctor()`.

## Requirement

### Functional

- Verify home directory presence, home schema currency (`detectHomeVersionStatus`), `wikis.json` presence, registered wiki local paths, and `defaultWiki` validity.
- Inspect bundled template drift when `bundledTemplatesDir` is supplied, recommending `diffwiki templates refresh` without clobbering custom templates.
- Append caller-supplied `extraDiagnostics` so `apps/diffwiki` injects search engine, UI daemon, and CLI shim diagnostics seamlessly.

### Non-Functional

- Speed & offline safety: make zero network or remote GitHub API calls.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  CLI["apps/diffwiki cmd/doctor.ts"] --> Doctor["doctor.ts (doctor)"]
  Doctor --> Paths["paths.ts"]
  Doctor --> Migrate["migrate.ts (detectHomeVersionStatus)"]
  Doctor --> Config["config.ts"]
  Doctor --> Registry["registry.ts"]
  Doctor --> Templates["templates.ts (inspectTemplateDrift)"]
```

### Data and Control Flow

```mermaid
flowchart TD
  Start["doctor(opts)"] --> Home["Check DIFFWIKI_HOME + versionStatus"]
  Home --> Reg["Check wikis.json presence"]
  Reg --> Current{"current or fresh?"}
  Current -->|"yes"| Wikis["Check each wiki.path on disk + defaultWiki"]
  Current -->|"no"| Skip["Skip registry reads (report migration/update error)"]
  Wikis --> Tpl["Optional inspectTemplateDrift(bundledTemplatesDir)"]
  Skip --> Tpl
  Tpl --> Extra["Append extraDiagnostics"]
  Extra --> Return["Return Diagnostic[]"]
```

### Interfaces and Contracts

```ts
import { doctor, type Diagnostic } from 'diffwiki-core';

const diagnostics: Diagnostic[] = await doctor({
  bundledTemplatesDir: '/path/to/templates',
  cliVersion: '0.27.1',
  extraDiagnostics: [],
});
```

```ts
interface DoctorOptions {
  bundledTemplatesDir?: string;
  cliVersion?: string;
  extraDiagnostics?: Diagnostic[];
}

interface Diagnostic {
  level: 'ok' | 'warn' | 'error';
  message: string;
}

function doctor(opts?: DoctorOptions): Promise<Diagnostic[]>;
```

## Implementation

- Helper functions (`appendHomeVersionDiagnostic`, `appendWikiDiagnostics`, `appendTemplateDiagnostics`) keep `doctor()` below ESLint cyclomatic complexity 15.

## References

- [Core Overview](index.md)
- [`UserService` (`services.md`)](services.md)
- Source: `libs/diffwiki-core/src/doctor.ts`
