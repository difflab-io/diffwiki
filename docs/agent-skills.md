# Agent skills

Agent skills sit on top of the diffwiki CLI. The CLI writes articles, manages remembered wikis, syncs wiki branches, and allocates source records. Skills fill source-record Markdown directly so original quotations, raw harness sessions, and human review feedback stay intact.

diffwiki ships `dw-*` skills for authoring, forgetting, recalling, syncing, linting, learning, and maintaining wikis. Install them via the agentskills CLI. If you install skills before diffwiki, run `/dw-install` to bootstrap the CLI.

## CLI surface for skills

| Command | Purpose |
|---|---|
| `diffwiki list [--json]` | List remembered wikis with source kind, path, and `writable` state. |
| `diffwiki add <target> [-p <subdir>] [-n <slug>] [--hidden]` | Register a local Git directory or remote Git URL (`diffwiki.yaml` or `docs/`). |
| `diffwiki init [-n <slug>] [-p <dir>]` | Initialize a single-path `diffwiki.yaml` in the current Git repo and register it. |
| `diffwiki remove <slug> [--delete-clone] [--force]` | Unregister a wiki (leaves disk files untouched by default; `--delete-clone` deletes only `wikis/<slug>/repo` and keeps `meta/`). |
| `diffwiki refresh [slug]` | Pull remote updates and re-check cached push permissions. |
| `diffwiki migrate [--dry-run]` | Copy legacy v1 collections and metadata into v2 first-class wikis with SHA-256 verification. |
| `diffwiki lint [-w current\|all\|<slugs>] [--prefix <folder>]` | Lint entries against template shapes. Exits 1 on error and skips system wikis. |
| `diffwiki search query [-w a,b,c] [--prefix <folder>]` | Search across wikis and optional nested topic folders. |
| `diffwiki link <repo> [-w <slug>] [--json]` | Link a wiki to a GitHub repository (`<owner>/<repo>` or URL) on branch `user/<username>`. |
| `diffwiki pull [-w <slug>] [--prefer <side>] [--json]` | Pull updates across all remote wikis (or one wiki with `-w`). |
| `diffwiki draft list \| create \| update \| edit \| discard \| delete \| publish` | Manage unpublished drafts on `user/<username>` (`--personal` default) or shared `learning/<topic>` PRs, and publish single pages to `main`. |
| `diffwiki push [-w <slug>] [--pr] [--learning <topic>] [--merge] [--json]` | Push personal drafts to `origin/user/<username>` (no PR unless `--pr`), or push a topic-isolated rolling `learning/<topic>` PR. |
| `diffwiki sync [-w <slug>] [--pr] [--prefer <side>] [--merge] [--json]` | Run `pull` then `push` across all remote wikis (or one wiki with `-w`). |
| `diffwiki status [-w <slug>] [--fetch] [--json]` | Show sync status, open PRs, learning PRs, and overlap warnings across wikis. |
| `diffwiki article create "<[wiki[/subpath]:]title>" …` | Create a directory article (`<slug>/index.md` + `.meta/`) inside a writable wiki. |
| `diffwiki article history "<[wiki[/subpath]:]slug>" [--sha <sha>]` | Inspect rename-safe commit history and historical `.meta/records/`. |
| `diffwiki article remove "<[wiki[/subpath]:]slug>"` | Remove `<slug>/index.md` from a writable wiki while preserving `.meta/`. |
| `diffwiki config set showSystem true` | Reveal system-audience content in search, navigation, and the UI. |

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

Skills write Git-tracked learning records under `<slug>/.meta/records/` (with supporting visual or report files under `<slug>/.meta/artifacts/`) and keep raw harness sessions and attachments Git-ignored under `<slug>/.meta/local/` and `<slug>/.meta/attachments/`. See [Source Metadata & Provenance](user-guide/source-metadata.md) and [`diffwiki-core` History & Metadata](architecture/diffwiki-core/history-and-metadata.md).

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

| Shape | Purpose | Budget |
|---|---|---|
| `guide` | Explains the reasoning behind a topic and connects related patterns | 1500–5000 tok |
| `recipe` | Documents one contained pattern with a single canonical example | 50–1000 tok |
| `recipe-with-steps` | Gives an ordered sequence of steps | 100–1500 tok |
| `reference` | Describes commands, flags, configuration keys, types, or APIs | 300–2000 tok |
| `collection-index` | Groups and links a wiki or folder's articles by topic without prose | 100–500 tok |

Shapes are discovered via `diffwiki templates list`. Customize or add shapes in `~/.diffwiki/templates/`.
