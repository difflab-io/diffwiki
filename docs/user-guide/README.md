# Diffwiki User Guide

Diffwiki is a Git-native knowledge base. Each wiki maps to one Git repository (or one subdirectory inside a monorepo), with permission-aware editing, personal drafts, rolling agent learning pull requests, single-page publishing, full-text search, and a local SvelteKit web UI.

## Mental Model

```mermaid
flowchart LR
  Repo["Git repo (diffwiki.yaml or docs/)"] --> Wiki["Registered wiki (~/.diffwiki/wikis.json)"]
  Wiki --> Main["main = published articles + tracked .meta/records/"]
  Wiki --> Personal["user/<username> = personal & local agent drafts"]
  Wiki --> Learning["learning/<topic> = shared rolling agent PRs"]
  Personal -->|"diffwiki draft publish"| Main
  Learning -->|"diffwiki draft publish or PR merge"| Main
```

- **Published truth lives on `main`.** Readers view committed pages and their full Git version history without touching your local working tree.
- **Unpublished work lives on draft branches.** Your personal drafts stay on `user/<username>` (no PR opened by default), while shared agent learnings batch into topic-isolated `learning/<topic>` PRs.
- **Evidence travels beside every article.** Structured learning records and visual artifacts live in `<slug>/.meta/records/` and `<slug>/.meta/artifacts/` so reviewers see proof directly in pull requests and in the `/meta` view.

## Guides

| Guide | Covers |
| --- | --- |
| [Wikis, Discovery & Policy](wikis.md) | First-class wikis, `diffwiki.yaml` configuration, contribution policies, migrations, and safe removal |
| [Sync, Drafts & Publishing](sync-and-publishing.md) | Personal drafts vs rolling `learning/<topic>` PRs, `DraftSelector`, single-page publishing, and branch Rulesets |
| [Source Metadata & Provenance](source-metadata.md) | Colocated `<slug>/.meta/` storage, tracked records & artifacts vs local captures, deprecation, and `/meta` views |
| [CLI & Web UI Reference](cli-and-ui.md) | Complete CLI commands, local web UI routes, search, and static site export |

## Requirements

- Bun 1.4+ and Node.js 24 (managed by `mise`)
- Git
- `gh` CLI (authenticated) for GitHub permission checks, pull requests, and single-page publishing

## Quick Start

```bash
# 1. Initialize a wiki inside a Git repository (writes diffwiki.yaml)
cd my-project
diffwiki init -n my-project -p wiki

# 2. Or add any local Git repo or remote Git URL (needs diffwiki.yaml or docs/)
diffwiki add https://github.com/owner/repo
diffwiki add ~/notes-repo -n personal

# 3. Pick a default wiki so you can omit the slug prefix
diffwiki config set defaultWiki personal

# 4. Create a personal draft and publish that single page to main
diffwiki draft create "personal/tooling:mise-setup" --title "Setting up mise" -b "# Setting up mise

Install mise, then run \`mise install\`." --commit
diffwiki draft publish "personal/tooling:mise-setup"

# 5. Search, inspect history, or launch the local web UI
diffwiki search query mise -w personal --prefix tooling
diffwiki article history "personal/tooling:mise-setup"
diffwiki ui up
```

## Related Documentation

- [Architecture Overview](../architecture.md) — monorepo packages and system boundaries
- [Agent Skills](../agent-skills.md) — `dw-*` skills and authoring templates
- [Development Guide](../development-guide.md) — local setup, `mise` tasks, and npm publishing
