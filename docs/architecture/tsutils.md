# `@diffwiki/tsutils` — software architecture

## Overview

`@diffwiki/tsutils` (`libs/tsutils`) is a private, local-only workspace library that holds generic, non-domain TypeScript utilities shared across `libs/*` and `apps/*`. It is never published to npm. Publishable packages bundle its code via `tsup` `noExternal`, and `apps/wiki` vendors its browser-safe source alongside `@diffwiki/ui` for standalone static builds. Domain logic (wiki registries, configuration schemas, search, and UI components) stays outside this library.

## Requirement

- Expose focused, tree-shakeable subpath modules grouped by extension family: isomorphic modules at `./<module>` (`./logx`, `./migrations`, `./pathx`, `./semver`, `./service`, `./slug`) and Node/server-only modules at `./server/<module>` (`./server/fsx`, `./server/logx`, `./server/netx`, `./server/processx`).
- Keep isomorphic modules and the root barrel (`src/index.ts`) free of Node built-ins so web client bundles never pull `node:fs` or `node:child_process`.
- Keep CLI logging strictly on `process.stderr` plus rotating file sinks (`./server/logx`) and keep console logging idempotent across Vite SSR reloads (`./logx`).
- Keep `@diffwiki/tsutils` strictly private (`"private": true`), free of diffwiki domain types, and within `oxlint` complexity limits.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  Core["libs/diffwiki-core"] --> Fsx["tsutils/server/fsx"]
  Core --> Logx["tsutils/logx"]
  Core --> Slug["tsutils/slug"]
  Core --> Semver["tsutils/semver"]
  Core --> Mig["tsutils/migrations"]
  TsInstall["libs/tsinstall"] --> Fsx
  TsInstall --> Proc["tsutils/server/processx"]
  Cli["apps/diffwiki"] --> Fsx
  Cli --> ServerLogx["tsutils/server/logx"]
  Cli --> Netx["tsutils/server/netx"]
  Cli --> Proc
  Wiki["apps/wiki"] --> Logx
  Wiki --> Pathx["tsutils/pathx"]
  Wiki --> Service["tsutils/service"]
  Mig --> Semver
  ServerLogx --> Logx
  Service --> Logx
```

- `src/logx.ts`: isomorphic LogTape library logger factory, level resolution, line formatting, and idempotent console configuration.
- `src/migrations.ts`: generic SemVer-keyed migration pipeline primitives with reverse-order rollback on failure.
- `src/pathx.ts`: URL base-path helpers (`ensureTrailingSlash`, `withBasePath`, `stripBasePath`) and directory containment guard (`assertPathInsideDir`).
- `src/semver.ts`: lightweight SemVer parsing, comparison, and max selection.
- `src/service.ts`: typed `defineService` factory pairing scoped injectable LogTape loggers with overridable dependency defaults.
- `src/slug.ts`: lowercase filesystem-safe `slugify` and `slugifyPath`.
- `src/server/fsx.ts`: Node-only atomic writes, executable and symlink probes, and SHA-256 verified file and tree copy helpers.
- `src/server/logx.ts`: Node-only `process.stderr` and rotating file sink configuration.
- `src/server/netx.ts`: Node-only TCP port availability probing (`isPortFree`), free port discovery (`findFreePort`), and HTTP readiness polling (`waitForHttp`).
- `src/server/processx.ts`: Node-only shell-free subprocess execution and PATH command checks.

### Interfaces and Contracts

Import from explicit subpaths rather than the root barrel. Isomorphic modules live at `@diffwiki/tsutils/<module>`, Node/server-only modules live at `@diffwiki/tsutils/server/<module>`, and future browser-only modules belong under `@diffwiki/tsutils/client/<module>`.

| Subpath | Runtime | Purpose |
| --- | --- | --- |
| `@diffwiki/tsutils/logx` | Browser and Node | LogTape library loggers, level resolution, formatting, and console setup |
| `@diffwiki/tsutils/migrations` | Browser and Node | SemVer-keyed migration pipeline with rollback |
| `@diffwiki/tsutils/pathx` | Browser and Node | Base-path URL normalization and directory containment checks |
| `@diffwiki/tsutils/semver` | Browser and Node | SemVer parsing, comparison, and max selection |
| `@diffwiki/tsutils/service` | Browser and Node | Typed service factory with injectable LogTape loggers and dependency defaults |
| `@diffwiki/tsutils/slug` | Browser and Node | Filesystem-safe title and path slugging |
| `@diffwiki/tsutils/server/fsx` | Node only | Atomic file writes, probes, and SHA-256 verified copies |
| `@diffwiki/tsutils/server/logx` | Node only | Stderr and rotating file sink setup for CLI processes |
| `@diffwiki/tsutils/server/netx` | Node only | TCP port checks, free port selection, and HTTP readiness polling |
| `@diffwiki/tsutils/server/processx` | Node only | Shell-free subprocess execution and PATH lookups |

#### `@diffwiki/tsutils/server/fsx`

**Node only**

```ts
import { atomicWriteFile, copyTreeVerified, verifyCopies } from '@diffwiki/tsutils/server/fsx';

await atomicWriteFile('/tmp/config.json', JSON.stringify({ version: 1 }));
const copied = await copyTreeVerified('/src/dir', '/dst/dir');
await verifyCopies(copied);
```

| Export | Signature / Kind | Description |
| --- | --- | --- |
| `atomicWriteFile` | `(targetPath: string, content: string) => Promise<void>` | Write via sibling temp file and atomic rename. |
| `pathExists` | `(targetPath: string) => Promise<boolean>` | Return `true` when `targetPath` exists on disk. |
| `isExecutable` | `(filePath: string) => Promise<boolean>` | Return `true` for an existing executable regular file. |
| `safeRealpath` | `(target: string) => Promise<string>` | Resolve symlinks, falling back to `path.resolve`. |
| `sha256File` | `(filePath: string) => Promise<FileDigest>` | Return byte size and SHA-256 hex digest. |
| `copyFileVerified` | `(sourcePath: string, targetPath: string) => Promise<CopiedFile>` | Copy a file and verify byte count and SHA-256. |
| `copyTreeVerified` | `(sourceDir: string, targetDir: string) => Promise<CopiedFile[]>` | Recursively copy a directory tree with checksum records. |
| `verifyCopies` | `(files: readonly CopiedFile[]) => Promise<{ copiedFiles: number; verifiedChecksums: number }>` | Re-read copied destinations and throw `ChecksumVerificationError` on mismatch. |
| `assertTargetFree` | `(targetPath: string) => Promise<void>` | Throw `TargetConflictError` if a file or non-empty directory exists. |
| `ChecksumVerificationError` | `class extends Error` | Error carrying `mismatches: string[]` on digest failure. |
| `TargetConflictError` | `class extends Error` | Error thrown when a destination path is occupied. |

#### `@diffwiki/tsutils/logx`

**Browser and Node**

```ts
import { configureConsoleLogging, createLibLogger, resolveLogLevel } from '@diffwiki/tsutils/logx';

configureConsoleLogging({ root: 'diffwiki', level: resolveLogLevel() });
const log = createLibLogger('diffwiki', 'search');
```

| Export | Signature / Kind | Description |
| --- | --- | --- |
| `LOG_LEVELS` | `readonly LogLevel[]` | Supported levels from `'trace'` through `'fatal'`. |
| `createLibLogger` | `(root: string, scope: string \| readonly string[]) => Logger` | Acquire a LogTape logger under `[root, ...scope]`. |
| `resolveLogLevel` | `(env?, envKey = 'LOG_LEVEL', fallback = 'warning') => LogLevel` | Parse a log level (aliasing `warn` to `warning`) with fallback. |
| `formatLogLine` | `(record: LogRecord) => string` | Format a record as single-line `LEVEL [category] message {props}`. |
| `configureConsoleLogging` | `(opts: ConsoleLoggingOptions) => boolean` | Idempotently configure a console sink; safe across SSR reloads. |

#### `@diffwiki/tsutils/server/logx`

**Node only**

```ts
import { configureStderrAndFileLogging } from '@diffwiki/tsutils/server/logx';

configureStderrAndFileLogging({ root: 'diffwiki', level: 'info', logFilePath: '/tmp/cli.log' });
```

| Export | Signature / Kind | Description |
| --- | --- | --- |
| `configureStderrAndFileLogging` | `(opts: StderrFileLoggingOptions) => boolean` | Idempotently configure `process.stderr` and rotating file sinks; never writes to `stdout`. |

#### `@diffwiki/tsutils/server/processx`

**Node only**

```ts
import { hasCommand, runCommand, splitCommand } from '@diffwiki/tsutils/server/processx';

if (await hasCommand('git')) {
  const { stdout } = await runCommand('git', splitCommand('status --short'));
}
```

| Export | Signature / Kind | Description |
| --- | --- | --- |
| `runCommand` | `(cmd: string, args: readonly string[], opts?: RunCommandOptions) => Promise<CommandResult>` | Execute a binary without a shell and return `stdout` and `stderr`. |
| `hasCommand` | `(cmd: string, timeoutMs = 3000) => Promise<boolean>` | Check whether `cmd` resolves on `PATH` (`which`/`where`). |
| `splitCommand` | `(raw: string) => string[]` | Split a whitespace-delimited command string into argv tokens. |

#### `@diffwiki/tsutils/semver`

**Browser and Node**

```ts
import { compareSemver, maxSemver, parseSemver } from '@diffwiki/tsutils/semver';

const parsed = parseSemver('0.23.0-rc.1');
const latest = maxSemver('0.22.0', '0.23.0-rc.1');
```

| Export | Signature / Kind | Description |
| --- | --- | --- |
| `ParsedSemver` | `interface` | Structured `{ major, minor, patch, prerelease }` value. |
| `parseSemver` | `(raw: string) => ParsedSemver \| null` | Parse a SemVer string (with optional leading `v`), or return `null`. |
| `compareSemver` | `(a: string, b: string) => number` | Compare two valid SemVer strings; throws `RangeError` if invalid. |
| `maxSemver` | `(first: string, ...rest: string[]) => string` | Return the highest SemVer string among the arguments. |

#### `@diffwiki/tsutils/service`

**Browser and Node**

```ts
import { defineService } from '@diffwiki/tsutils/service';

export const createHealthService = defineService({
  name: 'health',
  root: 'diffwiki',
  create: ({ logger }) => ({
    check: () => logger.debug('health check'),
  }),
});
```

| Export | Signature / Kind | Description |
| --- | --- | --- |
| `ServiceContext` | `interface` | Runtime `{ name, logger, deps }` passed to `create`. |
| `ServiceOptions` | `interface` | Optional `{ logger, deps }` overrides for a service instance. |
| `ServiceDefinition` | `interface` | Input spec `{ name, root?, scope?, defaults?, create }`. |
| `ServiceFactory` | `type` | Callable factory tagged with `readonly serviceName`. |
| `defineService` | `<TService, TDeps>(spec: ServiceDefinition<TService, TDeps>) => ServiceFactory<TService, TDeps>` | Build a typed service factory with default scoped LogTape logger and overridable deps. |

#### `@diffwiki/tsutils/migrations`

**Browser and Node**

```ts
import { defineMigration, defineMigrationContext, runMigrations } from '@diffwiki/tsutils/migrations';

const ctx = defineMigrationContext((dir: string, base) => ({ ...base, dir }));
const step = defineMigration(ctx, { id: 'init', fromVersion: '0.1.0', toVersion: '0.2.0', apply: async () => {} });
await runMigrations(ctx, { input: '/data', currentVersion: '0.1.0', targetVersion: '0.2.0', appliedIds: new Set(), migrations: [step] });
```

| Export | Signature / Kind | Description |
| --- | --- | --- |
| `defineMigrationContext` | `<TInput, TCtx>(build) => MigrationContextToken<TInput, TCtx>` | Create a typed context token that infers `TCtx` across steps. |
| `defineMigration` | `(context, step: MigrationStep<TCtx>) => MigrationStep<TCtx>` | Validate and register a SemVer-keyed migration step. |
| `selectPendingMigrations` | `(currentVersion, targetVersion, appliedIds, migrations) => MigrationStep<TCtx>[]` | Filter unapplied steps in range and order by ascending `toVersion`. |
| `runMigrations` | `(context, opts: RunMigrationsPipelineOptions<TInput, TCtx>) => Promise<MigrationPipelineResult>` | Execute pending steps in order and run reverse `rollback` hooks on failure. |
| `MigrationDefinitionError` | `class extends Error` | Thrown when a step has an empty `id`, invalid SemVer, or non-advancing range. |

#### `@diffwiki/tsutils/slug`

**Browser and Node**

```ts
import { slugify, slugifyPath } from '@diffwiki/tsutils/slug';

slugify('## Hello, World!'); // "hello-world"
slugifyPath('Guide / Getting Started'); // "guide/getting-started"
```

| Export | Signature / Kind | Description |
| --- | --- | --- |
| `slugify` | `(input: string) => string` | Convert text to a lowercase, filesystem-safe slug (fallback `'untitled'`). |
| `slugifyPath` | `(input: string) => string` | Slugify each `/`-delimited path segment while preserving separators. |

#### `@diffwiki/tsutils/pathx`

**Browser and Node**

```ts
import { assertPathInsideDir, stripBasePath, withBasePath } from '@diffwiki/tsutils/pathx';

withBasePath('/docs', '/wiki/'); // "/wiki/docs"
stripBasePath('/wiki/docs', '/wiki/'); // "/docs"
assertPathInsideDir('/root', '/root/notes/a.md');
```

| Export | Signature / Kind | Description |
| --- | --- | --- |
| `ensureTrailingSlash` | `(value: string) => string` | Ensure a URL prefix starts and ends with `/`. |
| `withBasePath` | `(href: string, base: string) => string` | Prefix `href` with `base` without duplicate slashes. |
| `stripBasePath` | `(pathname: string, base: string) => string` | Remove a leading `base` mount prefix, defaulting to `'/'`. |
| `assertPathInsideDir` | `(rootDir: string, candidatePath: string) => string` | Normalize POSIX segments and throw if `candidatePath` escapes `rootDir`. |

#### `@diffwiki/tsutils/server/netx`

**Node only**

```ts
import { findFreePort, isPortFree, waitForHttp } from '@diffwiki/tsutils/server/netx';

const port = await findFreePort(4321);
const free = await isPortFree(port);
const ready = await waitForHttp(`http://127.0.0.1:${port}`, { timeoutMs: 5000 });
```

| Export | Signature / Kind | Description |
| --- | --- | --- |
| `isPortFree` | `(port: number, host = '127.0.0.1') => Promise<boolean>` | Return `true` when TCP `port` on `host` can be bound. |
| `findFreePort` | `(start: number, host = '127.0.0.1', maxOffset = 100) => Promise<number>` | Return the first bindable TCP port in `start..start + maxOffset - 1`. |
| `waitForHttp` | `(url: string, opts?: WaitForHttpOptions) => Promise<boolean>` | Poll `url` until an HTTP response arrives or `timeoutMs` elapses. |

## Implementation

### Packaging and Dependency Direction

`@diffwiki/tsutils` sits at the bottom of the workspace dependency graph. `@logtape/logtape` and `@logtape/file` are declared as optional peer dependencies so consumers keep one shared LogTape global instance instead of bundling duplicate copies. Published packages (`libs/diffwiki-core`, `apps/diffwiki`) declare `@diffwiki/tsutils` in `devDependencies` and bundle it via `tsup` `noExternal: [/^@diffwiki\/tsutils/]`.

### Testing

Colocated specs (`migrations.spec.ts`, `logx.spec.ts`, `service.spec.ts`, `slug.spec.ts`, `pathx.spec.ts`, `server/logx.spec.ts`, `server/netx.spec.ts`) guard invariants not exercised directly by E2E tests.

## References

- Source: `libs/tsutils/src/`
- Repository conventions: `AGENTS.md`
