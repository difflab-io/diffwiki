# `lint.ts`: software architecture

## Overview

`libs/diffwiki-core/src/lint.ts` validates wiki articles against frontmatter, heading, link, and template token-budget rules while skipping `system` wikis and `.meta/` provenance directories.

## Requirement

### Functional

- Validate individual articles (`lintArticle`) and multi-wiki / prefix scopes (`lintWikis`).
- Emit structured `LintFinding` entries (`error` vs `warn`) with file paths and rule descriptions.
- Skip `system`-audience wikis and all dot-prefixed directories (`.meta/`).

### Non-Functional

- Isolation: never mutate files on disk; callers (`diffwiki lint` / `dw-lint`) decide exit codes and rewrite actions.

## Design

### Components and Responsibilities

```mermaid
flowchart LR
  CLI["apps/diffwiki cmd/lint.ts"] --> Lint["lint.ts"]
  Lint --> FM["frontmatter.ts"]
  Lint --> Wikis["wikis.ts (listWikis, resolveCwdWiki)"]
```

### Interfaces and Contracts

```ts
import { lintArticle, lintWikis, type LintResult } from 'diffwiki-core';

const fileReport = await lintArticle('/path/to/wiki/recipes/setup/index.md');
const report: LintResult = await lintWikis({ wikis: ['personal'], prefix: 'recipes' });
```

```ts
type LintLevel = 'error' | 'warn';

interface LintFinding {
  level: LintLevel;
  rule: string;
  message: string;
}

interface LintFileResult {
  file: string;
  findings: LintFinding[];
}

interface LintResult {
  files: LintFileResult[];
  errors: number;
  warnings: number;
}

function lintArticle(filePath: string, opts?: { rootDir?: string }): Promise<LintFileResult>;
function lintWikis(opts?: { wikis?: string[]; prefix?: string }): Promise<LintResult>;
```

## Implementation

- Token budgets are estimated deterministically from body text length without external tokenizer dependencies.

## References

- [Core Overview](index.md)
- Source: `libs/diffwiki-core/src/lint.ts`
