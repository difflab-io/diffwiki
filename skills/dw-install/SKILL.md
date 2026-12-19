---
name: dw-install
description: Install or update the diffwiki CLI. Triggers on "dw install", "set up diffwiki", "install diffwiki", "update diffwiki", or when a dw-* skill reports diffwiki is missing. Installs or updates the diffwiki CLI and offers to initialize a wiki.
---

# dw-install

Ensure the `diffwiki` CLI is present and up to date. Run this when a `dw-*` skill can't find `diffwiki` or needs an upgrade. This skill owns CLI install and update — templates and wiki setup belong to `/dw-init`.

## Steps

1. **Detect.** Run `diffwiki --version`. If it prints a version and the user asked to install, skip to step 3. If the user asked to update, run `diffwiki update` and skip to step 3.
2. **Install the CLI.** Run `npm i -g diffwiki` (fallback: `pnpm add -g diffwiki`). Re-run `diffwiki --version`. If it still fails, tell the user to install Node ≥ 20 / npm and stop.
3. **Post-upgrade check.** Run `diffwiki doctor`. If you upgraded via `npm i -g` manually and `doctor` reports pending migrations, a stale UI server, or outdated templates/skills, run `diffwiki update --skip-install` (or `diffwiki migrate` for migrations only). Report any remaining `✖`.
4. **Offer setup.** Suggest `/dw-init` to create a wiki and seed the authoring templates (`~/.diffwiki/templates`, via `diffwiki templates init`).

## Rules

- Install or update the global `diffwiki` package; never overwrite user-customized templates or skills.
- Idempotent; safe to re-run.
