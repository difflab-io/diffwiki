# `repo.ts` & `registry.ts`: software architecture

## Overview

`repo.ts` discovers wiki content roots inside Git repositories (`diffwiki.yaml` first, `docs/` fallback), computes stable `<repoId>:<subPath>` identities, and inspects local branch/upstream status. `registry.ts` reads and atomically writes `~/.diffwiki/wikis.json` (schema v2), enforcing `assertHomeCurrent()` on every read and seeding colocated `.meta/` on registration.

## Requirement

### Functional

- Discover single-path `diffwiki.yaml` (`path` defaults to `.`) before falling back to `docs/`, throwing `WikiSourceNotFoundError` when neither exists.
- Normalize subpaths and generate stable `<repoId>:<subPath>` wiki IDs so multiple monorepo subdirectories register independently.
- Enforce home schema currency before reading `wikis.json` and update `wikis.json` atomically on register/unregister.

### Non-Functional

- Durability: write `wikis.json` through `@diffwiki/tsutils/server/fsx` `atomicWriteFile()` so concurrent readers never observe partial JSON.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  Wikis["wikis.ts"] --> Repo["repo.ts"]
  Wikis --> Registry["registry.ts"]
  Site["site.ts"] --> Repo
  Sync["sync.ts"] --> Registry
  Doctor["doctor.ts"] --> Registry

  Repo --> Git["git.ts"]
  Repo --> Project["project.ts"]
  Repo --> Registry
  Registry --> Migrate["migrate.ts (assertHomeCurrent)"]
  Registry --> Config["config.ts"]
  Registry --> Meta["meta.ts"]
  Registry --> Paths["paths.ts"]
```

### Interfaces and Contracts

```ts
import { computeWikiId, discoverWikiInRepo, readRegistry, registerWiki, resolveCwdWiki } from 'diffwiki-core';

const discovered = await discoverWikiInRepo('/path/to/repo', 'docs-sub');
const id = computeWikiId('github.com/acme/repo', discovered.subPath);
const reg = await readRegistry();
const cwdWiki = await resolveCwdWiki(process.cwd());
```

#### `repo.ts`

```ts
interface DiscoveredWikiSource {
  contentPath: string;
  subPath: string;
  title?: string;
  via: 'diffwiki.yaml' | 'docs';
}

interface WikiGitStatus {
  branch?: string;
  ahead?: number;
  behind?: number;
  dirty?: boolean;
}

function normalizeSubPath(subPath?: string): string;
function computeWikiId(repoIdentifier: string, subPath?: string): string;
function discoverWikiInRepo(repoRoot: string, subPath?: string): Promise<DiscoveredWikiSource>;
function resolveCwdWiki(cwd?: string): Promise<WikiEntry | undefined>;
function wikiGitStatus(entry: WikiEntry): Promise<WikiGitStatus | undefined>;
```

#### `registry.ts`

```ts
interface WikiRegistry {
  version: 2;
  wikis: WikiEntry[];
}

function readRegistry(): Promise<WikiRegistry>;
function writeRegistry(registry: WikiRegistry): Promise<void>;
function registerWiki(entry: WikiEntry): Promise<WikiEntry>;
function unregisterWiki(slug: string): Promise<WikiEntry>;
```

## Implementation

- `readRegistry()` runs `assertHomeCurrent()` on every invocation so stale pre-migration homes are rejected before any read or write.
- `registerWiki()` ensures `config.json` and wiki-root `.meta/META.md` exist when registering a writable wiki.

## References

- [Core Overview](index.md)
- [`wikis.ts`](wikis.md)
- Source: `libs/diffwiki-core/src/repo.ts`, `libs/diffwiki-core/src/registry.ts`
