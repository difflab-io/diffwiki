# `@diffwiki/tsutils` — software architecture

## Overview

`@diffwiki/tsutils` (`libs/tsutils`) is a private, local-only workspace library that holds generic, non-domain TypeScript utilities shared across `libs/*` and `apps/*`. It is never published to npm. Publishable packages bundle its code via `tsup` `noExternal`, and `apps/wiki` bundles its browser-safe source alongside `@diffwiki/ui` directly through Vite workspace resolution (`ssr.noExternal`). Domain logic (wiki registries, configuration schemas, search, and UI components) stays outside this library.

## Requirement

- Expose focused, tree-shakeable subpath modules grouped by extension family: isomorphic modules at `./<module>` (`./logx`, `./migrations`, `./pathx`, `./semver`, `./slug`) and Node/server-only modules at `./server/<module>` (`./server/fsx`, `./server/logx`, `./server/netx`, `./server/processx`).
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
  Mig --> Semver
  ServerLogx --> Logx
```

- `src/logx.ts`: isomorphic LogTape library logger factory, level resolution, line formatting, and idempotent console configuration.
- `src/migrations.ts`: generic SemVer-keyed migration pipeline primitives with reverse-order rollback on failure.
- `src/pathx.ts`: URL base-path helpers (`ensureTrailingSlash`, `withBasePath`, `stripBasePath`) and directory containment guard (`assertPathInsideDir`).
- `src/semver.ts`: lightweight SemVer parsing, comparison, and max selection.
- `src/slug.ts`: lowercase filesystem-safe `slugify` and `slugifyPath`.
- `src/server/fsx.ts`: Node-only atomic writes, executable and symlink probes, and SHA-256 verified file and tree copy helpers.
- `src/server/logx.ts`: Node-only `process.stderr` and rotating file sink configuration.
- `src/server/netx.ts`: Node-only TCP port availability probing (`isPortFree`), free port discovery (`findFreePort`), and HTTP readiness polling (`waitForHttp`).
- `src/server/processx.ts`: Node-only shell-free subprocess execution and PATH command checks.

### Interfaces and Contracts

Import from explicit subpaths rather than the root barrel. Isomorphic modules live at `@diffwiki/tsutils/<module>`, Node/server-only modules live at `@diffwiki/tsutils/server/<module>`, and browser-only modules belong under `@diffwiki/tsutils/client/<module>`.

#### `@diffwiki/tsutils/server/fsx` (Node only)

```ts
import { atomicWriteFile, copyTreeVerified, verifyCopies } from '@diffwiki/tsutils/server/fsx';

await atomicWriteFile('/tmp/config.json', JSON.stringify({ version: 1 }));
const copied = await copyTreeVerified('/src/dir', '/dst/dir');
await verifyCopies(copied);
```

```ts
function atomicWriteFile(targetPath: string, content: string): Promise<void>;
function pathExists(targetPath: string): Promise<boolean>;
function isExecutable(filePath: string): Promise<boolean>;
function safeRealpath(target: string): Promise<string>;
function sha256File(filePath: string): Promise<FileDigest>;
function copyFileVerified(sourcePath: string, targetPath: string): Promise<CopiedFile>;
function copyTreeVerified(sourceDir: string, targetDir: string): Promise<CopiedFile[]>;
function verifyCopies(files: readonly CopiedFile[]): Promise<{ copiedFiles: number; verifiedChecksums: number }>;
function assertTargetFree(targetPath: string): Promise<void>;
class ChecksumVerificationError extends Error { mismatches: string[] }
class TargetConflictError extends Error {}
```

#### `@diffwiki/tsutils/logx` (Browser and Node)

```ts
import { configureConsoleLogging, createLibLogger, resolveLogLevel } from '@diffwiki/tsutils/logx';

configureConsoleLogging({ root: 'diffwiki', level: resolveLogLevel() });
const log = createLibLogger('diffwiki', 'search');
```

```ts
const LOG_LEVELS: readonly LogLevel[];
function createLibLogger(root: string, scope: string | readonly string[]): Logger;
function resolveLogLevel(env?: Record<string, string | undefined>, envKey?: string, fallback?: LogLevel): LogLevel;
function formatLogLine(record: LogRecord): string;
function configureConsoleLogging(opts: ConsoleLoggingOptions): boolean;
```

#### `@diffwiki/tsutils/server/logx` (Node only)

```ts
import { configureStderrAndFileLogging } from '@diffwiki/tsutils/server/logx';

configureStderrAndFileLogging({ root: 'diffwiki', level: 'info', logFilePath: '/tmp/cli.log' });
```

```ts
function configureStderrAndFileLogging(opts: StderrFileLoggingOptions): boolean;
```

#### `@diffwiki/tsutils/server/processx` (Node only)

```ts
import { hasCommand, runCommand, splitCommand } from '@diffwiki/tsutils/server/processx';

if (await hasCommand('git')) {
  const { stdout } = await runCommand('git', splitCommand('status --short'));
}
```

```ts
function runCommand(cmd: string, args: readonly string[], opts?: RunCommandOptions): Promise<CommandResult>;
function hasCommand(cmd: string, timeoutMs?: number): Promise<boolean>;
function splitCommand(raw: string): string[];
```

#### `@diffwiki/tsutils/semver` (Browser and Node)

```ts
import { compareSemver, maxSemver, parseSemver } from '@diffwiki/tsutils/semver';

const parsed = parseSemver('0.23.0-rc.1');
const latest = maxSemver('0.22.0', '0.23.0-rc.1');
```

```ts
interface ParsedSemver { major: number; minor: number; patch: number; prerelease: string[] }
function parseSemver(raw: string): ParsedSemver | null;
function compareSemver(a: string, b: string): number;
function maxSemver(first: string, ...rest: string[]): string;
```

#### `@diffwiki/tsutils/migrations` (Browser and Node)

```ts
import { defineMigration, defineMigrationContext, runMigrations } from '@diffwiki/tsutils/migrations';

const ctx = defineMigrationContext((dir: string, base) => ({ ...base, dir }));
const step = defineMigration(ctx, { id: 'init', fromVersion: '0.1.0', toVersion: '0.2.0', apply: async () => {} });
await runMigrations(ctx, { input: '/data', currentVersion: '0.1.0', targetVersion: '0.2.0', appliedIds: new Set(), migrations: [step] });
```

```ts
function defineMigrationContext<TInput, TCtx>(build: (input: TInput, base: BaseMigrationContext) => TCtx): MigrationContextToken<TInput, TCtx>;
function defineMigration<TInput, TCtx>(context: MigrationContextToken<TInput, TCtx>, step: MigrationStep<TCtx>): MigrationStep<TCtx>;
function selectPendingMigrations<TCtx>(currentVersion: string, targetVersion: string, appliedIds: ReadonlySet<string>, migrations: readonly MigrationStep<TCtx>[]): MigrationStep<TCtx>[];
function runMigrations<TInput, TCtx>(context: MigrationContextToken<TInput, TCtx>, opts: RunMigrationsPipelineOptions<TInput, TCtx>): Promise<MigrationPipelineResult>;
class MigrationDefinitionError extends Error {}
```

#### `@diffwiki/tsutils/slug` (Browser and Node)

```ts
import { slugify, slugifyPath } from '@diffwiki/tsutils/slug';

slugify('## Hello, World!'); // "hello-world"
slugifyPath('Guide / Getting Started'); // "guide/getting-started"
```

```ts
function slugify(input: string): string;
function slugifyPath(input: string): string;
```

#### `@diffwiki/tsutils/pathx` (Browser and Node)

```ts
import { assertPathInsideDir, stripBasePath, withBasePath } from '@diffwiki/tsutils/pathx';

withBasePath('/docs', '/wiki/'); // "/wiki/docs"
stripBasePath('/wiki/docs', '/wiki/'); // "/docs"
assertPathInsideDir('/root', '/root/notes/a.md');
```

```ts
function ensureTrailingSlash(value: string): string;
function withBasePath(href: string, base: string): string;
function stripBasePath(pathname: string, base: string): string;
function assertPathInsideDir(rootDir: string, candidatePath: string): string;
```

#### `@diffwiki/tsutils/server/netx` (Node only)

```ts
import { findFreePort, isPortFree, waitForHttp } from '@diffwiki/tsutils/server/netx';

const port = await findFreePort(4321);
const free = await isPortFree(port);
const ready = await waitForHttp(`http://127.0.0.1:${port}`, { timeoutMs: 5000 });
```

```ts
function isPortFree(port: number, host?: string): Promise<boolean>;
function findFreePort(start: number, host?: string, maxOffset?: number): Promise<number>;
function waitForHttp(url: string, opts?: WaitForHttpOptions): Promise<boolean>;
```

## Implementation

### Packaging and Dependency Direction

`@diffwiki/tsutils` sits at the bottom of the workspace dependency graph. `@logtape/logtape` and `@logtape/file` are declared as optional peer dependencies so consumers keep one shared LogTape global instance instead of bundling duplicate copies. Published packages (`libs/diffwiki-core`, `apps/diffwiki`) declare `@diffwiki/tsutils` in `devDependencies` and bundle it via `tsup` `noExternal: [/^@diffwiki\/tsutils/]`.

### Testing

Colocated specs (`migrations.spec.ts`, `logx.spec.ts`, `service.spec.ts`, `slug.spec.ts`, `pathx.spec.ts`, `server/logx.spec.ts`, `server/netx.spec.ts`) guard invariants not exercised directly by E2E tests.

## References

- Source: `libs/tsutils/src/`
- Repository conventions: `AGENTS.md`
