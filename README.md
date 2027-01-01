# diffwiki

[![npm version](https://img.shields.io/npm/v/diffwiki)](https://www.npmjs.com/package/diffwiki)
[![GitHub release](https://img.shields.io/github/v/release/difflab-io/diffwiki)](https://github.com/difflab-io/diffwiki/releases)
[![CI](https://github.com/difflab-io/diffwiki/actions/workflows/on-merge.yml/badge.svg)](https://github.com/difflab-io/diffwiki/actions/workflows/on-merge.yml)
[![Docs](https://img.shields.io/badge/docs-difflab--io.github.io-blue)](https://difflab-io.github.io/diffwiki/)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)

diffwiki is a git-native knowledge base: each wiki maps directly to one Git repository (or a subdirectory inside one), with zero-config URL loading, push-permission-aware editability, full-text search, and a local SvelteKit web UI.

> **Live showcase:** https://difflab-io.github.io/diffwiki/ — a diffwiki that documents itself, built from `wiki/` via `diffwiki.yaml` and deployed by diffwiki's own static exporter.

## Features

- **One wiki = one Git source** — every remembered wiki in `~/.diffwiki/wikis.json` maps to one local or remote Git repository (or monorepo subdirectory). Topics live as plain nested folders inside a wiki.
- **Visit any Git URL to load a wiki** — visit `/github.com/<owner>/<repo>` (or paste a Git URL on the home page) in the local web UI, or run `diffwiki add <url>`. Any repo with `diffwiki.yaml` or a `docs/` folder loads automatically.
- **Permission-aware editability** — local-only repos are writable; remote GitHub repos probe `ForgeAdapter.canPush()` (`gh api`) so wikis you cannot push to open read-only instead of failing mid-edit.
- **Safe copy-only migration** — `diffwiki migrate` copies legacy v1 `collections/` and `meta/` into a consolidated `~/.diffwiki/wikis/personal/repo` and per-wiki `wikis/<slug>/meta/` with SHA-256 verification while leaving legacy files intact.
- **Personal drafts, rolling learning PRs, and single-page publish** — keep personal and local agent drafts on `user/<username>` (`diffwiki sync` with no unsolicited PRs), batch shared agent learnings into fast-forward-safe `learning/<topic>` PRs, and publish single pages to `main` via `diffwiki draft publish` with automatic reconciliation.
- **Colocated provenance & version history** — store Git-tracked learning records (`<slug>/.meta/records/`) and visual proof artifacts (`<slug>/.meta/artifacts/`) beside every article, inspect rename-safe commit history via `diffwiki article history` or the History drawer, and browse provenance inline at `/<wiki>/<slug>/meta`.
- **Plugin-based search** — built-in zero-dependency BM25 engine plus optional subprocess search plugins (`diffwiki-ripgrep` for fast keyword search, `diffwiki-qmd` for semantic/hybrid search) with wiki (`-w`) and folder (`--prefix`) filtering.
- **Single-wiki static export** — `diffwiki site export -o ./dist` exports the default wiki by default (or `--project`, `-w <slugs>`, `--all`) as a fully static site deployable to GitHub Pages.
- **Local web UI** — a SvelteKit 2 + Svelte 5 app (`apps/wiki`) for browsing remembered wikis, opening Git URLs, reading rendered articles, exploring the knowledge graph, and searching.
- **Agent skills** — `/dw-remember`, `/dw-recall`, `/dw-lint`, `/dw-learn`, `/dw-dream`, `/dw-sync`, `/dw-forget`, `/dw-init`, `/dw-install`, `/dw-help`. See [docs/agent-skills.md](docs/agent-skills.md).

## Requirements

- Bun 1.4+ and Node.js 24 (managed by [mise](https://mise.jdx.dev/getting-started.html))
- Git (and `gh` CLI for GitHub push-permission probing and PR sync)

Run `mise install` to install all tools, then `mise run install` for workspace dependencies.

## Quick Start

```bash
git clone https://github.com/difflab-io/diffwiki.git
cd diffwiki
mise install
mise run install
```

List workspace tasks with `mise tasks`, then build and test:

```bash
mise run build
mise run test
mise run e2e
```

## Documentation

- [User Guide](docs/user-guide/README.md) — wikis, drafts & publishing, source metadata, CLI commands, and local web UI
- [Architecture](docs/architecture.md) — monorepo packages (`cli`, `app`, `diffwiki-core`, `diffwiki-graph`, `diffwiki-search`, `ui`, `tsutils`, `tsinstall`)
- [Agent Skills](docs/agent-skills.md) — `dw-*` skill workflow and authoring templates
- [Infrastructure](docs/infrastructure.md) — CI/CD and publishing details

## References

- [mise - dev tool manager](https://mise.jdx.dev/)
- [Conventional Commits](https://www.conventionalcommits.org/)
- [GitHub Actions](https://docs.github.com/en/actions)
