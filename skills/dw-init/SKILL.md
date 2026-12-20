---
name: dw-init
description: Guided diffwiki setup for a project or repo. Triggers on "dw init", "set up a wiki", "initialize diffwiki", "create a wiki". Sets up an in-repo wiki or registers a Git repo wiki and configures recall context.
---

# dw-init

Guided setup. Run the diffwiki CLI for every mutation — never edit registry/state files directly. Read `references/setup.md` for exact commands.

## Steps

1. **Detect context.** Run `git rev-parse --show-toplevel 2>/dev/null` to see if we're in a repo, and `diffwiki list` to show remembered wikis. If `diffwiki list` reports `LegacyMigrationRequiredError`, stop and guide the user through `diffwiki migrate --dry-run` then `diffwiki migrate` first. Seed the authoring templates (idempotent, never overwrites): `diffwiki templates init`.

2. **Ask location** (AskUserQuestion, "How should this wiki be set up?"):
   - _In this repo_ (recommended when in a repo) — initialize `diffwiki.yaml` pointing to `wiki/` (or a chosen subdirectory), tracked in Git with the code.
   - _Add an existing local or remote Git repo_ — register a local Git directory or remote Git URL (`diffwiki add <path|url>`).

3. **Create or register it.**
   - In-repo: ask for the slug (default = repo name) and path (default `wiki`), then run `diffwiki init -n <slug> -p <path>`.
   - Existing/remote Git repo: ask for the path or Git URL, then run `diffwiki add <target>`.

4. **Set recall context** (in-repo). Show the current `diffwiki list` and ask (multi-select) which wikis `dw-recall` should search from within this repo — typically this repo's wiki plus `personal` (or any shared wiki). Apply it with `diffwiki context set <a,b,c>` (see `references/setup.md`) — never hand-edit `diffwiki.yaml`.

5. **Offer indexing.** If a search plugin is installed (`diffwiki plugin list`), offer to run `diffwiki search index`.

6. **Confirm.** Print the wiki path, editability (`writable` vs read-only), `context.wikis`, and next steps: `/dw-remember` to add knowledge, `/dw-recall` to search.

## Rules

- One AskUserQuestion per decision; sensible defaults; never chain needless questions.
- Mutate wikis/config only via the `diffwiki` CLI — no direct filesystem writes. Recall context goes through `diffwiki context set`; template seeding through `diffwiki templates init`.
- Ensure `~/.diffwiki/templates` is seeded (`diffwiki templates init`, step 1) so the authoring skills/agents find the templates.
- If not in a git repo and the user picked in-repo, offer to `git init` first.
