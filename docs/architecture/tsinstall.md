# `@diffwiki/tsinstall` — software architecture

## Overview

`@diffwiki/tsinstall` (`libs/tsinstall`) is a private, local-only workspace library that isolates TypeScript/JS CLI installation, shim discovery across PATH and version managers, and target-binary re-execution. Keeping this plumbing out of `apps/diffwiki` lets CLI commands focus on diffwiki orchestration while supporting standard JS/TS package managers cleanly.

## Requirement

### Functional

- FR1: Detect how a running TypeScript CLI script was installed (`npm-global`, `pnpm-global`, `bun-global`, `workspace-local`, or `npx-ephemeral`).
- FR2: Scan `PATH` and common Node/Bun version-manager directories (`mise`, `nvm`, `volta`, `bun`, Homebrew) to report installed binary paths, resolved versions, and conflicts.
- FR3: Install or upgrade a global package through the detected package manager (`npm`, `pnpm`, `bun`) and run `mise reshim` when `mise` is available.
- FR4: Re-execute a newly installed CLI binary and parse its structured JSON report.

### Non-Functional

- NFR1: Fast shim version probing by reading `../package.json` in parallel before falling back to `<bin> --version`.
- NFR2: Strictly private (`"private": true`); bundled into `apps/diffwiki` via `tsup` `noExternal` so published packages carry no private dependency.
- NFR3: Zero diffwiki domain coupling; all package names and binary names are parameters.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  Update["apps/diffwiki/src/update.ts"] --> TsInstall["libs/tsinstall"]
  TsInstall --> Fsx["tsutils/server/fsx"]
  TsInstall --> Proc["tsutils/server/processx"]
  TsInstall --> PkgMgr["npm / pnpm / bun + mise reshim"]
  TsInstall --> NextBin["Newly installed CLI binary"]
```

- `detectInstallMethod`: classifies the active script path into a package-manager or local/ephemeral mode.
- `detectBinaryShims`: collects executable candidates across `PATH` and manager bin dirs, scopes `activePath` strictly to `PATH`, and probes versions in parallel.
- `installGlobalPackage`: skips global install for local/ephemeral runs with a remediation hint, supports dry-run previews, runs package install, and invokes `mise reshim`.
- `reExecJsonBinary`: executes the upgraded binary (via `process.execPath` for `.js`/`.mjs` scripts) and parses stdout JSON.

### Data and Control Flow

During `diffwiki update`, `apps/diffwiki` calls `installGlobalPackage`, resolves the active binary via `detectBinaryShims({ scanOnlyPath: true })`, and hands off post-install reconciliation to the newly installed binary with `reExecJsonBinary(nextBin, ['update', '--skip-install', '--json', ...])`.

### Interfaces and Contracts

- `InstallMethod`, `ShimEntry`, `ShimReport`, `DetectShimsOptions`, `InstallPackageOptions`, `InstallPackageResult`.
- `detectInstallMethod(execScriptPath?, workspaceMarker?)`
- `buildInstallCommand(method, pkgName, target?)`
- `detectBinaryShims(binName, opts?)`
- `installGlobalPackage(opts)`
- `reExecJsonBinary<T>(binPath, args)`

## Implementation

### Dependency Direction and Bundling

`libs/tsinstall` depends only on `@diffwiki/tsutils` and Node built-ins. `apps/diffwiki` lists `@diffwiki/tsinstall` in `devDependencies` and bundles it with `noExternal: [/^@diffwiki\/tsinstall/]`.

### Testing

Behavior is verified end-to-end by `e2e/cli/update.e2e.test.ts` (stubbed installer, re-exec handoff, and multi-shim `PATH` conflict detection).

## References

- Source: `libs/tsinstall/src/index.ts`
- Consumer: `apps/diffwiki/src/update.ts`
- Follow-up packaging ticket: DIFF-411
