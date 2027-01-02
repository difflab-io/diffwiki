# `repo.ts`: software architecture

## Overview

`libs/diffwiki-core/src/repo.ts` discovers wiki content roots inside Git repositories (`diffwiki.yaml` first, `docs/` fallback), computes stable `<repoId>:<subPath>` identities, resolves the active wiki for a working directory, and inspects local branch/upstream status.

## Requirement

### Functional

- Discover single-path `diffwiki.yaml` (`path` defaults to `.`) before falling back to `docs/`, throwing `WikiSourceNotFoundError` when neither exists.
- Normalize subpaths and generate stable `<repoId>:<subPath>` wiki IDs so multiple monorepo subdirectories register independently.
- Resolve the registered wiki matching a working directory (`resolveCwdWiki`) and report local Git branch and ahead/behind status (`wikiGitStatus`).

### Non-Functional

- Purity: delegate generic Git probing to `@diffwiki/tsutils/server/gitx` and registry reads to `store/`.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  Wikis["wikis.ts"] --> Repo["repo.ts"]
  Site["site.ts"] --> Repo
  Articles["articles.ts"] --> Repo
  Lint["lint.ts"] --> Repo

  Repo --> Git["@diffwiki/tsutils/server/gitx"]
  Repo --> Config["config/ (readProjectConfig)"]
  Repo --> Store["store/ (readRegistry)"]
```

### Interfaces and Contracts

```ts
import { computeWikiId, discoverWikiInRepo, resolveCwdWiki, wikiGitStatus } from 'diffwiki-core';

const discovered = await discoverWikiInRepo('/path/to/repo', 'docs-sub');
const id = computeWikiId('github.com/acme/repo', discovered.subPath);
const cwdWiki = await resolveCwdWiki(process.cwd());
const status = cwdWiki ? await wikiGitStatus(cwdWiki) : undefined;
```

#### Core Types & Functions

```ts
interface DiscoveredWikiSource {
  contentPath: string;
  subPath: string;
  title?: string;
  detectedVia: 'diffwiki.yaml' | 'docs';
}

interface WikiGitStatus {
  branch?: string;
  ahead?: number;
  behind?: number;
  dirty?: boolean;
}

function normalizeSubPath(subPath?: string): string;
function computeWikiId(repoIdentifier: string, subPath?: string): string;
function discoverWikiInRepo(repoRoot: string, subPath?: string, hint?: string): Promise<DiscoveredWikiSource>;
function resolveCwdWiki(cwd?: string): Promise<WikiEntry | undefined>;
function wikiGitStatus(entry: WikiEntry): Promise<WikiGitStatus | undefined>;
```

## Implementation

- `normalizeSubPath()` strips leading `./`, collapses redundant slashes, and normalizes root paths to `.`.
- `resolveCwdWiki()` resolves symlinks via `realpath` before matching against registered `repoRoot` and `path` entries.

## References

- [Core Overview](index.md)
- [`store/`](store.md)
- [`wikis.ts`](wikis.md)
- Source: `libs/diffwiki-core/src/repo.ts`
