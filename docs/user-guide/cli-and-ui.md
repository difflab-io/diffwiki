# CLI & Web UI Reference

## Wikis

### List, Add, and Initialize

```bash
diffwiki list [--json]
diffwiki add <target> [-p <subdir>] [-n <slug>] [--hidden] [--json]
diffwiki init [-n <slug>] [-p <dir>] [--title <title>] [--json]
```

- `list` — list all remembered wikis with source kind, path, branch, and `writable` / `read-only` state.
- `add` — register a local Git directory or remote Git URL (`diffwiki.yaml` first, then `docs/`).
- `init` — create a repo wiki with `diffwiki.yaml` and register it.

### Refresh, Edit, Remove, and Migrate

```bash
diffwiki refresh [slug] [--json]
diffwiki edit [target] [--editor <cmd>]
diffwiki remove <slug> [--delete-clone] [-f|--force] [--json]
diffwiki migrate [--target <dir>] [--dry-run] [--json]
```

- `refresh` — fast-forward remote updates and re-check cached write permissions.
- `edit` — open a writable wiki or article (`wiki:slug`) in your configured editor.
- `remove` — unregister a wiki from `wikis.json`; `--delete-clone` deletes only a managed `wikis/<slug>/repo` clone.
- `migrate` — run pending SemVer home migrations with SHA-256 verification.

## Drafts & Publishing

All `draft` subcommands accept one mutually exclusive selector flag: `--personal` *(default)*, `--learning <topic>`, `--pr <number>`, or `--branch <ref>`.

### Inspect and Author Drafts

```bash
diffwiki draft list [wiki] [--scope all|personal|learning] [--topic <t>] [--fetch] [--json]
diffwiki draft create <target> [--title <t>] [-b <body>] [-t <tags>] [--commit] [--no-push] [--json]
diffwiki draft update <target> [--title <t>] [-b <body>] [-t <tags>] [--commit] [--no-push] [--json]
diffwiki draft edit <target> [--editor <cmd>]
```

- `draft list` — show personal drafts, open `learning/*` PRs, and cross-branch slug overlap warnings.
- `draft create` / `draft update` — create or modify an unpublished draft on the selected branch.
- `draft edit` — open a draft in your editor (isolates `learning/*` inside a managed linked worktree).

### Discard, Delete, and Publish Single Pages

```bash
diffwiki draft discard <target> [-m <msg>] [--json]
diffwiki draft delete <target> [-m <msg>] [--json]
diffwiki draft publish <target> [-m <msg>] [--json]
```

- `draft discard` — revert an article back to published `main` on the selected draft branch (auto-closes PR if empty).
- `draft delete` — remove an article completely from the draft branch (auto-closes PR if empty).
- `draft publish` — extract `<slug>/` onto `publish/<slug>`, merge or open for review, and reconcile affected `learning/*` and `user/*` branches.

## Articles & Tags

### Article CRUD & History

```bash
diffwiki article create "<[wiki[/folder]:]title>" [-b <body>] [-t <tags>] [--audience public|private|system] [--status draft|published|deprecated]
diffwiki article edit "<wiki:slug>" [--editor <cmd>]
diffwiki article remove "<[wiki[/folder]:]slug>"
diffwiki article history "<[wiki[/folder]:]slug>" [--limit <n>] [--sha <sha>] [--ref <ref>] [--json]
```

- `article create` — create `<slug>/index.md` and seed `<slug>/.meta/META.md`.
- `article remove` — delete `<slug>/index.md` while preserving `<slug>/.meta/` provenance.
- `article history` — list rename-safe commits or inspect historical prose and `.meta/records/` at `--sha` without changing checkout.

### Tags

```bash
diffwiki tags add "<[wiki[/folder]:]slug>" <comma,separated,tags>
diffwiki tags remove "<[wiki[/folder]:]slug>" <comma,separated,tags>
diffwiki tags set "<[wiki[/folder]:]slug>" <comma,separated,tags>
```

## Git Sync

### Link & Status

```bash
diffwiki link <repo> [-w <slug>] [--user <username>] [-f] [--json]
diffwiki status [-w <slug>] [--fetch] [--json]
```

- `link` — attach a GitHub remote and initialize branch `user/<username>`.
- `status` — show branch, ahead/behind counts, dirty/draft counts, open PRs, learning PRs, and overlap warnings.

### Pull, Push & Sync

```bash
diffwiki pull [-w <slug>] [--prefer remote|local|manual] [--continue|--abort] [--json]
diffwiki push [-w <slug>] [--pr] [--learning <topic>] [--path <rel>] [--merge] [--json]
diffwiki sync [-w <slug>] [--pr] [--prefer remote|local|manual] [--merge] [--json]
```

- `pull` — fetch and rebase personal branches across all remote wikis (or one with `-w`).
- `push` — push personal drafts to `origin/user/<username>` (no PR unless `--pr`), or push a fast-forward-safe rolling `learning/<topic>` PR.
- `sync` — run `pull` then `push` across all remote wikis (or one with `-w`).

## Search, Metadata, Templates & Operations

### Search

```bash
diffwiki search query [term] [-w <slugs>] [--prefix <folder>] [--engine <name>] [-t <type>]
diffwiki search index [--embed]
```

Searches across wikis using native BM25, bundled `ripgrep`, or optional `qmd`.

### Metadata & Templates

```bash
diffwiki meta init [wiki] [--json]
diffwiki meta new <wiki[:slug]> --template <shape> [--title <text>] [--json]
diffwiki meta deprecate <wiki>:<record-rel-path> [--superseded-by <path>] [--reason <text>] [--json]
diffwiki meta reindex [wiki] [--json]
diffwiki templates init | refresh | list [--category article|meta|all] [--json]
```

### Lint, Context & Config

```bash
diffwiki lint [-w current|all|<slugs>] [--prefix <folder>]
diffwiki context show | set <slugs> | add <slugs> | remove <slugs>
diffwiki config set | get <key> [value]
```

Config keys: `defaultWiki`, `defaultSearch`, `editor`, `showSystem`, `syncUser`.

### Site Export, Local UI, Doctor & Update

```bash
diffwiki site preview
diffwiki site export -o <dir> [--base /repo/] [-w <slugs> | --all | --project [dir]]
diffwiki ui up | open | status | down
diffwiki doctor [--fix] [--json]
diffwiki update
```

- `site export` — exports the default wiki by default, omitting `system`, `private`, `draft`, `.meta/`, and live-only routes, with precomputed `search-index.json` and `_data/graph.json`.
- `doctor` — inspects local home health, migrations, templates, search engines, UI server, and CLI shims.

## Local Web UI (`apps/wiki`)

Start the server with `diffwiki ui up` (or `mise run dev:ui` during development at `http://localhost:3000`).

### `/` (Home)

Search bar, remembered wiki pills (with lock indicator on read-only wikis), inline Git URL loader (live mode only), or migration prompt when home updates are pending.

### `/<host>/<owner>/<repo>[/<subpath>]` and `/open?url=<git-url>`

Live-only Git URL loaders: discover `diffwiki.yaml` or `docs/`, clone, register in `wikis.json`, and redirect to `/<slug>`.

### `/search?q=…&w=…&prefix=…`

Full-text search with wiki filter, folder prefix filter, and engine mode picker (`native`, `ripgrep`, `qmd`).

### `/<wiki>[/<slug>]`

Rendered article (Shiki code blocks, Mermaid diagrams, TOC, Knowledge Graph) or folder listing. Supports `?rev=<sha>`, `?draft=1`, `?pr=<n>`, `?branch=<ref>`, and the right-side History drawer.

### `/<wiki>/<slug>/meta`

Dedicated provenance view rendering all `.meta/records/*.md` and `.meta/artifacts/*` for the selected revision or draft with a nested `ON THIS PAGE` TOC.
