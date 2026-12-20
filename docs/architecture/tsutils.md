# `@diffwiki/tsutils` — software architecture

## Overview

`@diffwiki/tsutils` (`libs/tsutils`) is a private, local-only workspace library that holds generic, non-domain TypeScript utilities shared across `libs/*` and `apps/*`. It is never published to npm; publishable packages bundle its code via `tsup` `noExternal`. Domain logic (wiki collections, config schema, search, UI components) is explicitly out of scope.

## Requirement

### Functional

- FR1: Expose focused, tree-shakeable subpath modules grouped by extension family (`./fsx`, `./processx`, `./semver`, `./migrations`).
- FR2: Provide atomic file writes, executable/symlink probes, and SHA-256 verified file/tree copy helpers (`fsx`).
- FR3: Provide shell-free subprocess execution and PATH command checks (`processx`).
- FR4: Provide lightweight SemVer parsing, comparison, and max selection (`semver`).
- FR5: Provide generic SemVer-keyed migration pipeline primitives (`defineMigrationContext`, `defineMigration(ctx, step)`, `runMigrations(ctx, opts)`, `selectPendingMigrations`) with optional reverse-order `rollback` on failure (`migrations`).

### Non-Functional

- NFR1: Zero external runtime dependencies (Node standard library only).
- NFR2: Strictly private (`"private": true`); never listed in runtime `dependencies` of published npm packages.
- NFR3: Keep cyclomatic complexity at or below `oxlint` limits (`<= 15`) and follow `// types`, `// api`, `// helpers` module layout.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  Core["libs/diffwiki-core"] --> Fsx["tsutils/fsx"]
  Core --> Semver["tsutils/semver"]
  Core --> Mig["tsutils/migrations"]
  TsInstall["libs/tsinstall"] --> Fsx
  TsInstall --> Proc["tsutils/processx"]
  Cli["apps/diffwiki"] --> Fsx
  Cli --> Proc
  Mig --> Semver
```

- `src/fsx.ts`: atomic temp-file writes, `pathExists`, `isExecutable`, `safeRealpath`, `sha256File`, `copyFileVerified`, `copyTreeVerified`, `verifyCopies`, `assertTargetFree`, and `ChecksumVerificationError` / `TargetConflictError`.
- `src/processx.ts`: `runCommand`, `hasCommand`, and `splitCommand`.
- `src/semver.ts`: `parseSemver`, `compareSemver`, and `maxSemver`.
- `src/migrations.ts`: `defineMigrationContext` (creates a typed context token), `defineMigration(ctx, step)`, `runMigrations(ctx, opts)`, `selectPendingMigrations`, and `MigrationDefinitionError`.

### Data and Control Flow

`defineMigrationContext` creates a typed context token from a `(input, base) => ctx` builder. Passing that token into `defineMigration(ctx, step)` and `runMigrations(ctx, opts)` infers `ctx` automatically without explicit generics. `runMigrations` filters unapplied steps where `fromVersion <= currentVersion < toVersion <= targetVersion`, sorts by ascending `toVersion`, constructs `ctx`, and invokes each `apply(ctx)` sequentially. A step succeeds by resolving and fails by throwing; on non-dry-run failure, `runMigrations` invokes optional `rollback(ctx, err)` hooks in reverse order before rethrowing the original error.

### Interfaces and Contracts

- `@diffwiki/tsutils/fsx`: `atomicWriteFile`, `pathExists`, `isExecutable`, `safeRealpath`, `sha256File`, `copyFileVerified`, `copyTreeVerified`, `verifyCopies`, `assertTargetFree`.
- `@diffwiki/tsutils/processx`: `runCommand`, `hasCommand`, `splitCommand`.
- `@diffwiki/tsutils/semver`: `ParsedSemver`, `parseSemver`, `compareSemver`, `maxSemver`.
- `@diffwiki/tsutils/migrations`: `MigrationBase`, `MigrationContextToken`, `MigrationStep`, `AppliedMigrationStep`, `defineMigrationContext`, `defineMigration`, `runMigrations`, `selectPendingMigrations`.

## Implementation

### Packaging and Dependency Direction

`libs/tsutils` sits at the bottom of the workspace dependency graph and imports only `node:*` built-ins. Published consumers (`libs/diffwiki-core`, `apps/diffwiki`) declare `@diffwiki/tsutils` in `devDependencies` and inline it via `tsup` `noExternal: [/^@diffwiki\/tsutils/]`.

### Testing

Colocated `src/migrations.spec.ts` guards invariants not exercised by E2E (prerelease SemVer ordering, `defineMigrationContext` wiring, and reverse-order rollback on failure).

## References

- Source: `libs/tsutils/src/`
- Repository conventions: `AGENTS.md`
