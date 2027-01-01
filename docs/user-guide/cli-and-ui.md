# CLI & Web UI Reference

## CLI Command Reference

### Wikis

| Command | Description |
| --- | --- |
| `diffwiki list [--json]` | List remembered wikis with source kind, path, branch, and `writable`/`read-only` state |
| `diffwiki add <target> [-p <subdir>] [-n <slug>] [--hidden] [--json]` | Register a local Git directory or remote Git URL (`diffwiki.yaml` or `docs/`) |
| `diffwiki init [-n <slug>] [-p <dir>] [--title <title>] [--json]` | Initialize a repo wiki with `diffwiki.yaml` and register it |
| `diffwiki remove <slug> [--delete-clone] [-f\|--force] [--json]` | Unregister a wiki (`--delete-clone` deletes only managed `wikis/<slug>/repo`) |
| `diffwiki refresh [slug] [--json]` | Fast-forward remote updates and refresh cached write permissions |
| `diffwiki edit [target] [--editor <cmd>]` | Open a writable wiki or article (`wiki:slug`) in your editor |
| `diffwiki migrate [--target <dir>] [--dry-run] [--json]` | Run pending SemVer home migrations with SHA-256 verification |

### Drafts & Publishing

All `draft` subcommands accept `--personal` (default), `--learning <topic>`, `--pr <number>`, or `--branch <ref>`.

| Command | Description |
| --- | --- |
| `diffwiki draft list [wiki] [--scope all\|personal\|learning] [--topic <t>] [--fetch] [--json]` | List personal drafts, open `learning/*` PRs, and slug overlaps |
| `diffwiki draft create <target> [--title <t>] [-b <body>] [-t <tags>] [--commit] [--no-push] [--json]` | Create an unpublished draft article |
| `diffwiki draft update <target> [--title <t>] [-b <body>] [-t <tags>] [--commit] [--no-push] [--json]` | Update an existing draft article |
| `diffwiki draft edit <target> [--editor <cmd>]` | Open a draft in your editor (isolates `learning/*` in a managed worktree) |
| `diffwiki draft discard <target> [-m <msg>] [--json]` | Revert a draft article back to `main` (closes PR if empty) |
| `diffwiki draft delete <target> [-m <msg>] [--json]` | Remove a draft article from the draft branch (closes PR if empty) |
| `diffwiki draft publish <target> [-m <msg>] [--json]` | Publish a single page into `main` via `publish/<slug>` PR and reconcile affected drafts |

### Articles & Tags

| Command | Description |
| --- | --- |
| `diffwiki article create "<[wiki[/folder]:]title>" [-b <body>] [-t <tags>] [--audience …] [--status …]` | Create a directory article (`<slug>/index.md` + `.meta/`) |
| `diffwiki article remove "<[wiki[/folder]:]slug>"` | Delete `<slug>/index.md` while preserving `<slug>/.meta/` |
| `diffwiki article edit "<wiki:slug>" [--editor <cmd>]` | Open an article in your editor |
| `diffwiki article history "<[wiki[/folder]:]slug>" [--limit <n>] [--sha <sha>] [--ref <ref>] [--json]` | List rename-safe commits or inspect a past revision + `.meta/records/` |
| `diffwiki tags add \| remove \| set "<[wiki[/folder]:]slug>" <comma,separated,tags>` | Modify frontmatter tags on a writable article |

### Git Sync

| Command | Description |
| --- | --- |
| `diffwiki link <repo> [-w <slug>] [--user <username>] [-f] [--json]` | Link a wiki to a GitHub remote on branch `user/<username>` |
| `diffwiki pull [-w <slug>] [--prefer remote\|local\|manual] [--continue\|--abort] [--json]` | Pull updates across all remote wikis (or one wiki with `-w`) |
| `diffwiki push [-w <slug>] [--pr] [--learning <topic>] [--path <rel>] [--merge] [--json]` | Push personal drafts to `origin/user/<username>` (no PR unless `--pr`), or push a rolling `learning/<topic>` PR |
| `diffwiki sync [-w <slug>] [--pr] [--prefer …] [--merge] [--json]` | Run `pull` then `push` across all remote wikis (or one wiki with `-w`) |
| `diffwiki status [-w <slug>] [--fetch] [--json]` | Show branch, ahead/behind, dirty/draft counts, open PRs, and overlap warnings |

### Search, Metadata, Templates, Quality & Ops

| Command | Description |
| --- | --- |
| `diffwiki search query [term] [-w <slugs>] [--prefix <folder>] [--engine <name>] [-t <type>]` | Search across wikis using native BM25, bundled `ripgrep`, or optional `qmd` |
| `diffwiki search index [--embed]` | Rebuild search indexes |
| `diffwiki meta init \| new \| deprecate \| reindex …` | Manage colocated `.meta/` provenance records and indexes |
| `diffwiki templates init \| refresh \| list [--category article\|meta\|all]` | Manage bundled and user-overridden Markdown templates |
| `diffwiki lint [-w current\|all\|<slugs>] [--prefix <folder>]` | Validate article formatting and budgets |
| `diffwiki context show \| set \| add \| remove` | Manage `context.wikis` recall scope in `diffwiki.yaml` |
| `diffwiki config set \| get <key> [value]` | Manage `defaultWiki`, `defaultSearch`, `editor`, `showSystem`, `syncUser` |
| `diffwiki doctor [--fix] [--json]` | Check local home health, migrations, templates, search engines, UI server, and CLI shims |
| `diffwiki update` | Update the CLI binary and run pending migrations |
| `diffwiki site preview` | Preview the current repo's `diffwiki.yaml` locally |
| `diffwiki site export -o <dir> [--base /repo/] [-w <slugs> \| --all \| --project [dir]]` | Export a fully static site bundle (defaults to `defaultWiki`) |
| `diffwiki ui up \| open \| status \| down` | Manage the local SvelteKit web server |

## Local Web UI (`apps/wiki`)

Start the server with `diffwiki ui up` (or `mise run dev:ui` during development at `http://localhost:3000`).

| Route | Purpose |
| --- | --- |
| `/` | Search bar, remembered wiki pills (with lock indicator on read-only wikis), inline Git URL loader (live mode), or migration prompt |
| `/<host>/<owner>/<repo>[/<subpath>]` | Live-only direct Git URL loader: discovers `diffwiki.yaml` or `docs/`, clones, registers, and redirects to `/<slug>` |
| `/open?url=<git-url>` | Live-only query-param Git URL loader |
| `/search?q=…&w=…&prefix=…` | Full-text search with wiki filter, folder prefix filter, and engine mode picker |
| `/<wiki>[/<slug>]` | Rendered article (Shiki code blocks, Mermaid diagrams, TOC, Knowledge Graph) or folder listing. Supports `?rev=<sha>`, `?draft=1`, `?pr=<n>`, `?branch=<ref>` and right-side History drawer |
| `/<wiki>/<slug>/meta` | Dedicated provenance view rendering all `.meta/records/*.md` and `.meta/artifacts/*` for the selected revision or draft with a nested `ON THIS PAGE` TOC |

## Static Site Export

```bash
diffwiki site export -o ./dist --base /my-repo/ -w my-wiki
```

- Excludes `system`, `private`, and `draft` wikis/articles, `.meta/` directories, and live-only Git/draft routes.
- Precomputes `search-index.json` (browser-safe BM25) and `_data/graph.json` (settled coordinates) for instant static hydration with zero `/api/*` requests.
