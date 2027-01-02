# Agent skills

Agent skills sit on top of the diffwiki CLI. The CLI writes articles, manages remembered wikis, syncs wiki branches, and allocates source records. Skills fill source-record Markdown directly so original quotations, raw harness sessions, and human review feedback stay intact.

diffwiki ships `dw-*` skills for authoring, forgetting, recalling, syncing, linting, learning, and maintaining wikis. Install them via the agentskills CLI. If you install skills before diffwiki, run `/dw-install` to bootstrap the CLI.

## CLI surface for skills

### Wikis & Migrations

```bash
diffwiki list [--json]
diffwiki add <target> [-p <subdir>] [-n <slug>] [--hidden]
diffwiki init [-n <slug>] [-p <dir>]
diffwiki remove <slug> [--delete-clone] [--force]
diffwiki refresh [slug]
diffwiki migrate [--dry-run]
```

### Drafts, Articles & Sync

```bash
diffwiki draft list | create | update | edit | discard | delete | publish
diffwiki article create "<[wiki[/subpath]:]title>" …
diffwiki article history "<[wiki[/subpath]:]slug>" [--sha <sha>]
diffwiki article remove "<[wiki[/subpath]:]slug>"
diffwiki link <repo> [-w <slug>] [--json]
diffwiki pull [-w <slug>] [--prefer <side>] [--json]
diffwiki push [-w <slug>] [--pr] [--learning <topic>] [--merge] [--json]
diffwiki sync [-w <slug>] [--pr] [--prefer <side>] [--merge] [--json]
diffwiki status [-w <slug>] [--fetch] [--json]
```

### Search, Lint & Config

```bash
diffwiki search query [-w a,b,c] [--prefix <folder>]
diffwiki lint [-w current|all|<slugs>] [--prefix <folder>]
diffwiki config set showSystem true
```

`diffwiki.yaml` supports a recall context:
```yaml
title: my-repo
path: wiki
context:
  wikis: [my-repo, personal]
```

## The `system` audience & transcripts

`system` is a third audience (alongside `public` and `private`) for diffwiki-internal content. System wikis and articles stay hidden by default from `dw-recall`, search, lint, and the site until `showSystem` is enabled. `dw-learn` captures structured session summaries in the hidden `transcripts` wiki (`transcripts:<project>/<date>-<id>`, `--audience system`) and stores verbatim raw harness sessions, session artifacts, and `.difflab` plan/review feedback in `~/.diffwiki/wikis/transcripts/meta/`.

## Skills

- `dw-install`: install the diffwiki CLI.
- `dw-init`: initialize an in-repo wiki or add a Git repository wiki and configure recall context.
- `dw-remember`: create or update one templated draft routed to a writable wiki and topic folder (such as `personal/react/tanstack` or `personal/python/pydantic`), with `--research` for verified references.
- `dw-forget`: remove articles from `defaultWiki` or a named writable wiki after search confirmation, or unregister wikis via `diffwiki remove` (asking before `--delete-clone` or `--force`).
- `dw-recall`: fetch relevant entries as compact snippets while honoring `context.wikis` and excluding system content.
- `dw-sync`: run `diffwiki pull --json` then `diffwiki push --json` across remembered remote wikis (or one wiki with `-w`), skipping read-only wikis on push and never merging unless requested.
- `dw-lint`: run `diffwiki lint` and offer to tighten failures via `dw-reviewer` (skipping read-only wikis).
- `dw-learn`: mine a source into deduplicated drafts across `session`, `history`, and `repo` modes, capturing verbatim harness sessions and `.difflab` feedback into `transcripts` metadata and drafting approved candidates (`--yes` or `--auto` skips confirmation).
- `dw-dream`: run a periodic improve, dedupe, and prune pass on writable wikis using `transcripts` and source metadata (safe-by-default: drafts and deprecations only).
- `dw-help`: explain the diffwiki CLI and installed `dw-*` skills.

## Raw sources

Skills write Git-tracked learning records under `<slug>/.meta/records/` (with supporting visual or report files under `<slug>/.meta/artifacts/`) and keep raw harness sessions and attachments Git-ignored under `<slug>/.meta/local/` and `<slug>/.meta/attachments/`. See [Source Metadata & Provenance](user-guide/source-metadata.md), [`meta.ts`](architecture/diffwiki-core/meta.md), and [`history.ts`](architecture/diffwiki-core/history.md).

## Agents & Technical Writing Guide

- `dw-author`: writes or rewrites one entry following its template and `references/technical-writing-guide.md`, preserving human-authored text that passes lint on updates.
- `dw-reviewer`: lints and tightens entries to enforce token budgets, references, and `references/technical-writing-guide.md`.
- `dw-researcher`: gathers and verifies references before authoring.

Agents and `references/technical-writing-guide.md` copy into every skill from `skills/shared/`. The guide enforces five rules plus a mandatory second pass:
1. Use the `/simple-english` skill for all writing (simple language, short sentences, unambiguous domain diction).
2. Keep artifacts as terse as possible.
3. Avoid walls of text.
4. Avoid inline references to specific files or classes and long historical inventories in prose (place them in appendix summary tables at the end only if needed).
5. Prefer Mermaid or draw.io diagrams for system architecture, workflows, and processes, omitting prose when a diagram explains the point completely.
6. Take a second pass to shorten and simplify further.

## Authoring shapes

Each entry conforms to a template shape with a token budget, starts at `status: draft` until promoted, and carries real references:

- **`guide`** *(1500–5000 tok)* — explains the reasoning behind a topic and connects related patterns.
- **`recipe`** *(50–1000 tok)* — documents one contained pattern with a single canonical example.
- **`recipe-with-steps`** *(100–1500 tok)* — gives an ordered sequence of steps.
- **`reference`** *(300–2000 tok)* — describes commands, flags, configuration keys, types, or APIs.
- **`collection-index`** *(100–500 tok)* — groups and links a wiki or folder's articles by topic without prose.

Shapes are discovered via `diffwiki templates list`. Customize or add shapes in `~/.diffwiki/templates/`.
