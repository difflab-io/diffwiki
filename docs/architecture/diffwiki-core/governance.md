# `governance.ts`: software architecture

## Overview

`libs/diffwiki-core/src/governance.ts` provides standalone remote repository governance diagnostics: inspecting protected `origin/<defaultBranch>:diffwiki.yaml` policy, `.github/CODEOWNERS` presence, and GitHub Rulesets on `main`, `learning/**`, and `user/**`. It is intentionally decoupled from `doctor.ts` so local installation checks never perform remote GitHub API queries.

## Requirement

### Functional

- Report active `contributions.mode` and allowlist count from protected `origin/<defaultBranch>:diffwiki.yaml`.
- Detect `CODEOWNERS` in `.github/CODEOWNERS`, `CODEOWNERS`, or `docs/CODEOWNERS`.
- Inspect active GitHub repository Rulesets and flag misconfigurations against `ADR-0001` branch invariants (`main` protecting history, `learning/**` blocking force-pushes without requiring linear history, `user/**` permitting `--force-with-lease` rebases).

### Non-Functional

- Isolation: zero coupling to `doctor()`; accepts an injectable `CommandRunner` for deterministic offline tests.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  Caller["Policy / Governance callers & live E2E"] --> Gov["governance.ts (inspectRepoGovernance)"]
  Gov --> Project["project.ts (readProtectedProjectConfig)"]
  Gov --> Forge["forge.ts (parseGitUrl, CommandRunner)"]
  Gov --> GH["gh api repos/{owner}/{repo}/rulesets"]
```

### Data and Control Flow

```mermaid
flowchart TD
  Start["inspectRepoGovernance(entry)"] --> Policy["Read origin/<defaultBranch>:diffwiki.yaml"]
  Policy --> CO["Check CODEOWNERS file"]
  CO --> IsGH{"GitHub remote?"}
  IsGH -->|"no"| Done["Return Diagnostics"]
  IsGH -->|"yes"| Fetch["Fetch active Rulesets via gh api"]
  Fetch --> CheckMain["main: warn if missing non_fast_forward or deletion"]
  CheckMain --> CheckLearn["learning/**: error if required_linear_history; warn if no non_fast_forward"]
  CheckLearn --> CheckUser["user/**: error if non_fast_forward enabled"]
  CheckUser --> Done
```

### Interfaces and Contracts

```ts
import { inspectRepoGovernance, type Diagnostic } from 'diffwiki-core';

const diagnostics: Diagnostic[] = await inspectRepoGovernance(entry);
const errors = diagnostics.filter((d) => d.level === 'error');
```

```ts
interface InspectRepoGovernanceOptions {
  runner?: CommandRunner;
}

function inspectRepoGovernance(
  entry: Pick<WikiEntry, 'slug' | 'repoRoot' | 'source'>,
  opts?: InspectRepoGovernanceOptions,
): Promise<Diagnostic[]>;
```

## Implementation

- Degrades gracefully with a `warn` diagnostic if `gh` is unauthenticated or Rulesets API is unavailable for the repo's plan/visibility.

## References

- [Core Overview](index.md)
- [`doctor.ts`](doctor.md)
- [`project.ts`](project.md)
- Source: `libs/diffwiki-core/src/governance.ts`
