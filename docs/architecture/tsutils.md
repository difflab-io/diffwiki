# `@diffwiki/tsutils` — software architecture

## Overview

`@diffwiki/tsutils` (`libs/tsutils`) is a private, local-only workspace library that holds generic, non-domain TypeScript utilities shared across `libs/*` and `apps/*`. It is never published to npm. Publishable packages bundle its code via `tsup` `noExternal`, and `apps/wiki` vendors its browser-safe source alongside `@diffwiki/ui` for standalone static builds. Domain logic (wiki registries, configuration schemas, search, and UI components) stays outside this library.

## Requirement

- Expose focused, tree-shakeable subpath modules grouped by extension family (`./fsx`, `./logx`, `./logx-node`, `./processx`, `./semver`, `./migrations`, `./slug`, `./pathx`, `./netx`).
- Keep browser-safe modules (`./logx`, `./pathx`, `./slug`, `./semver`) free of Node built-ins so web client bundles never pull `node:fs` or `node:child_process`.
- Keep CLI logging strictly on `process.stderr` plus rotating file sinks (`./logx-node`) and keep console logging idempotent across Vite SSR reloads (`./logx`).
- Keep `@diffwiki/tsutils` strictly private (`"private": true`), free of diffwiki domain types, and within `oxlint` complexity limits.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  Core["libs/diffwiki-core"] --> Fsx["tsutils/fsx"]
  Core --> Logx["tsutils/logx"]
  Core --> Slug["tsutils/slug"]
  Core --> Semver["tsutils/semver"]
  Core --> Mig["tsutils/migrations"]
  TsInstall["libs/tsinstall"] --> Fsx
  TsInstall --> Proc["tsutils/processx"]
  Cli["apps/diffwiki"] --> Fsx
  Cli --> LogxNode["tsutils/logx-node"]
  Cli --> Netx["tsutils/netx"]
  Cli --> Proc
  Wiki["apps/wiki"] --> Logx
  Wiki --> Pathx["tsutils/pathx"]
  Mig --> Semver
  LogxNode --> Logx
```

- `src/fsx.ts`: atomic writes, executable and symlink probes, and SHA-256 verified file and tree copy helpers.
- `src/logx.ts`: browser-safe LogTape library logger factory, level resolution, line formatting, and idempotent console configuration.
- `src/logx-node.ts`: Node-only `process.stderr` and rotating file sink configuration.
- `src/processx.ts`: shell-free subprocess execution and PATH command checks.
- `src/semver.ts`: lightweight SemVer parsing, comparison, and max selection.
- `src/migrations.ts`: generic SemVer-keyed migration pipeline primitives with reverse-order rollback on failure.
- `src/slug.ts`: lowercase filesystem-safe `slugify` and `slugifyPath`.
- `src/pathx.ts`: URL base-path helpers (`ensureTrailingSlash`, `withBasePath`, `stripBasePath`) and directory containment guard (`assertPathInsideDir`).
- `src/netx.ts`: free TCP port discovery (`findFreePort`) and HTTP readiness polling (`waitForHttp`).

### Interfaces and Contracts

- `@diffwiki/tsutils/fsx`: `atomicWriteFile`, `pathExists`, `isExecutable`, `safeRealpath`, `sha256File`, `copyFileVerified`, `copyTreeVerified`, `verifyCopies`, `assertTargetFree`.
- `@diffwiki/tsutils/logx`: `LOG_LEVELS`, `createLibLogger`, `resolveLogLevel`, `formatLogLine`, `configureConsoleLogging`.
- `@diffwiki/tsutils/logx-node`: `configureStderrAndFileLogging`.
- `@diffwiki/tsutils/processx`: `runCommand`, `hasCommand`, `splitCommand`.
- `@diffwiki/tsutils/semver`: `ParsedSemver`, `parseSemver`, `compareSemver`, `maxSemver`.
- `@diffwiki/tsutils/migrations`: `defineMigrationContext`, `defineMigration`, `runMigrations`, `selectPendingMigrations`.
- `@diffwiki/tsutils/slug`: `slugify`, `slugifyPath`.
- `@diffwiki/tsutils/pathx`: `ensureTrailingSlash`, `withBasePath`, `stripBasePath`, `assertPathInsideDir`.
- `@diffwiki/tsutils/netx`: `findFreePort`, `waitForHttp`.

## Implementation

### Packaging and Dependency Direction

`@diffwiki/tsutils` sits at the bottom of the workspace dependency graph. `@logtape/logtape` and `@logtape/file` are declared as optional peer dependencies so consumers keep one shared LogTape global instance instead of bundling duplicate copies. Published packages (`libs/diffwiki-core`, `apps/diffwiki`) declare `@diffwiki/tsutils` in `devDependencies` and bundle it via `tsup` `noExternal: [/^@diffwiki\/tsutils/]`.

### Testing

Colocated specs (`migrations.spec.ts`, `logx.spec.ts`, `slug.spec.ts`, `pathx.spec.ts`, `netx.spec.ts`) guard invariants not exercised directly by E2E tests.

## References

- Source: `libs/tsutils/src/`
- Repository conventions: `AGENTS.md`
