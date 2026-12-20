# diffwiki CLI — User Guide

> A git-native knowledge base: every wiki maps directly to one Git repository (or a subdirectory inside one), with zero-config URL loading, push-permission-aware editability, full-text search, and a local SvelteKit web UI.

## Introduction

In diffwiki, one wiki equals one Git source. Remembered wikis live in `~/.diffwiki/wikis.json` (schema version 2). Managed clones and per-wiki source metadata live under `~/.diffwiki/wikis/<slug>/{repo,meta}`. Topics are organized as plain nested folders inside a wiki (for example `personal/typescript/vitest`) rather than separate wikis.

## Requirements

- Bun 1.4+ and Node.js 24 (managed by `mise`).
- Git (and `gh` CLI for GitHub push-permission probing and pull-request sync).
- Build workspace artifacts with `mise run build` before invoking the packaged binary.

## Quick Start

```bash
# 1. Initialize a wiki inside a Git repository (writes single-path diffwiki.yaml)
cd my-project
diffwiki init -n my-project -p wiki

# 2. Or add any local Git directory or remote Git URL (must have diffwiki.yaml or docs/)
diffwiki add https://github.com/owner/repo
diffwiki add ~/notes-repo -n personal

# 3. Pick a default wiki so you can omit the slug prefix
diffwiki config set defaultWiki personal

# 4. Create an article (supports nested topic folders)
diffwiki article create "personal/tooling:Setting up mise" -t tooling,setup -b "# Setting up mise

Install mise, then run \`mise install\`."

# 5. List and search
diffwiki list
diffwiki search query mise -w personal --prefix tooling
```

## Migrating from v1 (`collections/`)

When legacy `~/.diffwiki/registry.json` or `~/.diffwiki/collections/` exists without `wikis.json`, diffwiki blocks startup with `LegacyMigrationRequiredError` until you migrate. Migration is **copy-only** and SHA-256 verified:

```bash
diffwiki migrate --dry-run   # preview planned wikis and file counts (no disk changes)
diffwiki migrate             # copy legacy collections -> wikis/personal/repo/<topic>/ + wikis/<slug>/meta/
```

- Consolidates legacy global collections into `~/.diffwiki/wikis/personal/repo/<topic>/`, preserving Git history, branches, `origin`, drafts, private files, transcripts, and uncommitted edits.
- Preserves existing repo/external wikis pointing at their original directories.
- Verifies copied file count and SHA-256 digests before atomically writing `wikis.json` and recording the target SemVer `version` + `appliedMigrations` in `config.json`.
- Leaves legacy `collections/`, `registry.json`, and `meta/` intact on disk so nothing is ever lost.

## Command Reference

### Top-level wiki commands

- `diffwiki list [--json]` — list all remembered wikis with source kind, path, and `writable` / read-only state.
- `diffwiki add <target> [-p <subdir>] [-n <slug>] [--hidden] [--json]` — add a local Git directory or remote Git URL (`https://...` or `<owner>/<repo>`). Discovers `diffwiki.yaml` first, falls back to `docs/`, and rejects repos with neither (`WikiSourceNotFoundError`).
- `diffwiki init [-n <slug>] [-p <dir>] [--title <title>] [--json]` — create `<repo>/<dir>/`, write single-path `diffwiki.yaml`, and register the repo wiki.
- `diffwiki remove <slug> [--delete-clone] [-f|--force] [--json]` — unregister a wiki from `wikis.json`. Leaves disk files untouched by default. `--delete-clone` deletes only `wikis/<slug>/repo` (keeps `meta/`), refuses dirty/unpushed clones unless `--force` is passed, and never deletes user checkouts or `personal`.
- `diffwiki refresh [slug] [--json]` — pull fast-forward updates and re-probe cached push permissions for one wiki or all remembered wikis.
- `diffwiki edit [target] [--editor <cmd>]` — open a writable wiki directory or article (`wiki:slug`) in your editor (`WikiReadOnlyError` if read-only).
- `diffwiki migrate [--target <dir>] [--dry-run] [--json]` — copy legacy v1 layout into v2 first-class wikis with SHA-256 verification.

### Sync commands

- `diffwiki link <repo> [-w <slug>] [--user <username>] [-f] [--json]` — link a wiki to a GitHub remote and set up branch `user/<username>`.
- `diffwiki pull [-w <slug>] [--prefer remote|local|manual] [--continue|--abort] [--json]` — pull updates for all remote wikis by default, or one wiki with `-w`.
- `diffwiki push [-w <slug>] [--include-drafts] [--merge] [--json]` — push writable remote wikis with local changes (skipping read-only and local-only wikis during batch push; rejecting explicit `-w <readonly>` with `WikiReadOnlyError`).
- `diffwiki sync [-w <slug>] [--include-drafts] [--merge] [--json]` — pull then push across all remote wikis (or one wiki with `-w`).
- `diffwiki status [-w <slug>] [--fetch] [--json]` — inspect remote, branch, ahead/behind, dirty/draft state, and open PR across all wikis or one wiki.

### Articles and tags

- `diffwiki article create "<[wiki[/subpath]:]title>" [-b body] [-t tags]… [--audience public|private|system] [--status draft|published|deprecated]`
- `diffwiki article update "<[wiki[/subpath]:]slug>" [-b body] [-t tags]… [--audience …] [--status …]`
- `diffwiki article edit "<[wiki[/subpath]:]slug>" [--editor <cmd>]`
- `diffwiki article remove "<[wiki[/subpath]:]slug>"`
- `diffwiki tags add | remove | set "<[wiki[/subpath]:]slug>" <comma,separated,tags>`

All article and tag mutations enforce `writable: true` and reject read-only wikis with `WikiReadOnlyError`.

### Search and plugins

- `diffwiki search query [term] [-w <slugs>] [--prefix <folder>] [--engine <name>] [-t <type>] [--lex …] [--vec …] [--hyde …]`
- `diffwiki search index [--embed]`
- `diffwiki plugin install | register | list | remove`

### Quality, context, metadata, templates, config, and doctor

- `diffwiki lint [-w current|all|<slugs>] [--prefix <folder>]`
- `diffwiki context show | set <slugs> | add <slugs> | remove <slugs>` (manages `context.wikis` in `diffwiki.yaml`)
- `diffwiki meta init | new | reindex [wiki]` (stores provenance records under `~/.diffwiki/wikis/<slug>/meta/`)
- `diffwiki templates init | list [--category article|meta|all] [--json]`
- `diffwiki config set | get <key> [value]` (`defaultWiki`, `defaultSearch`, `editor`, `showSystem`, `syncUser`)
- `diffwiki doctor [--fix]`

### Site export and local web UI

- `diffwiki site preview` — preview the current repo's `diffwiki.yaml` locally.
- `diffwiki site export -o <dir> [--base /repo/] [-w <slugs> | --all | --project [dir]] [-f <globs>] [-e <globs>]` — exports the default wiki by default (precedence: `--project` → `-w` → `--all` → cwd wiki → `config.defaultWiki`).
- `diffwiki ui up | open | status | down` — manage the local `diffwiki-app` SvelteKit server.

## Local Web UI (`apps/wiki`)

Start the development server with `mise run dev` (`http://localhost:3000`).

| URL | Behavior |
|---|---|
| `/` | Logo, search bar, remembered wiki pills (with lock indicator on read-only wikis), inline Git URL open form (live mode only), or migration banner if legacy layout detected |
| `/<host>/<owner>/<repo>[/<subpath>]` | Live mode: discovers (`diffwiki.yaml` or `docs/`), clones, remembers, and redirects to `/<slug>`. Returns 422 if neither exists; disabled in static exports |
| `/open?url=<git-url>` | Live mode: opens any valid Git URL and redirects to `/<slug>` |
| `/search?q=…&w=…&prefix=…` | Full-text search with wiki dropdown, folder prefix filter, and engine mode picker |
| `/<wiki>[/<path>]` | Rendered article, folder index, or directory listing |

## Publishing (`diffwiki.yaml`)

```yaml
title: diffwiki
path: wiki
site:
  repo: https://github.com/difflab-io/diffwiki
  copyright:
    text: © 2026 Difflab
    url: https://github.com/difflab-io
  home:
    cards:
      - icon: rocket
        title: Getting Started
        subtitle: Install, create your first wiki, and publish it.
        link: /diffwiki/getting-started
context:
  wikis:
    - diffwiki
```

Build the showcase site with `mise run build:pages`.
