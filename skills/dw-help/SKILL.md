---
name: dw-help
description: Explain the diffwiki CLI and the available dw-* skills. Triggers on "dw help", "what diffwiki skills are there", "how do I use diffwiki", "what can diffwiki do", "help with diffwiki", "what dw skills do I have".
---

# dw-help

Orient the user to what diffwiki can do. Cover both the CLI and the installed agent skills.

## Steps

1. Check CLI version and health:
   ```bash
   diffwiki --version
   diffwiki doctor
   ```
   Report the version and any `✖` diagnostics from `doctor`. If `diffwiki` is not installed, direct the user to `/dw-install`.

2. Show the core CLI command surface:

   | Command group | Purpose |
   |---|---|
   | `diffwiki list` | List remembered wikis with source, path, and writable/read-only state |
   | `diffwiki add <target>` | Add a wiki from a local Git directory or remote Git URL (`diffwiki.yaml` or `docs/`) |
   | `diffwiki init` | Initialize a single-path `diffwiki.yaml` in the current Git repo and register it |
   | `diffwiki remove <slug>` | Unregister a wiki (leaves disk files untouched unless `--delete-clone`) |
   | `diffwiki refresh [slug]` | Pull remote updates and re-check push permissions |
   | `diffwiki rename <slug> --title <name>` | Change a remembered wiki's display name (optional `--sync-config` for `diffwiki.yaml`) |
   | `diffwiki edit [target]` | Open a writable wiki or article in your editor |
   | `diffwiki migrate` | Copy legacy v1 collections into v2 first-class wikis with SHA-256 verification |
   | `diffwiki link <repo>` | Link a wiki to a GitHub repository (`<owner>/<repo>` or URL) |
   | `diffwiki pull` | Pull updates for all remote wikis (or one wiki with `-w <slug>`) |
   | `diffwiki push` | Push personal drafts (`user/<username>`) or rolling learning PRs (`--learning <topic>`) |
   | `diffwiki sync` | Pull then push personal branches across remote wikis (opt-in `--pr`/`--merge`) |
   | `diffwiki status` | Show sync status, open learning PRs, and overlap warnings (`-w <slug>`) |
   | `diffwiki article` | Create, edit, remove, and view version history (`article history`) of wiki entries |
   | `diffwiki draft` | List, create, update, edit, discard, delete, and single-page `publish` drafts (`--personal` or `--learning`/`--pr`/`--branch`) |
   | `diffwiki search query` | Search across wikis (`-w <slugs>`, `--prefix <folder>`) |
   | `diffwiki search index` | Rebuild the search index for index-backed engines (such as `qmd`) |
   | `diffwiki templates list` | List available authoring and metadata shapes |
   | `diffwiki templates init` | Seed templates to `~/.diffwiki/templates/` |
   | `diffwiki templates refresh` | Refresh unmodified bundled templates while keeping user overrides |
   | `diffwiki update` | Upgrade the CLI, run pending migrations, restart stale UI servers, and refresh templates/skills (`--skip-install`, `--migrate-only`, `--check`) |
   | `diffwiki meta` | Capture and reindex provenance records in colocated `<slug>/.meta/` directories |
   | `diffwiki context` | Manage recall context (`context.wikis` in `diffwiki.yaml`) |
   | `diffwiki lint` | Check entries against template rules (`-w current\|all\|<slugs>`) |
   | `diffwiki config` | Read and write global configuration (`defaultWiki`, `defaultSearch`, `editor`, `showSystem`) |
   | `diffwiki doctor` | Check configuration, home version, search engines, UI server, shims, templates, and skills (`--fix`, `--json`) |
   | `diffwiki site preview` | Preview the repo wiki site |
   | `diffwiki site export` | Export the default wiki (or `-w <slugs>` / `--all`) as a static site |

   For full flag details, run `diffwiki <command> --help`.

3. List the installed `dw-*` skills:

   | Skill | Purpose | Trigger phrases |
   |---|---|---|
   | `/dw-install` | Install the diffwiki CLI | "install diffwiki", "set up diffwiki" |
   | `/dw-init` | Guided wiki setup and recall context | "set up a wiki", "initialize diffwiki" |
   | `/dw-remember` | Capture knowledge as a draft in a writable wiki + topic folder | "remember this", "add to the wiki" |
   | `/dw-forget` | Remove articles or unregister wikis through the CLI | "dw forget", "forget this", "remove wiki" |
   | `/dw-recall` | Fetch relevant entries into context | "recall from the wiki", "search the wiki" |
   | `/dw-sync` | Pull upstream changes, sync personal branches, push rolling learning PRs, and check overlaps | "dw sync", "diffwiki sync", "sync wiki" |
   | `/dw-lint` | Lint entries and offer fixes | "lint the wiki", "check the wiki" |
   | `/dw-learn` | Propose and draft learnings from a session, history, or repo | "dw learn", "capture what we did" |
   | `/dw-dream` | Periodic improve, dedupe, and prune pass | "tidy the wiki", "improve the wiki" |
   | `/dw-help` | CLI and skill reference | "dw help", "what can diffwiki do" |

4. Show the typical workflow:
   ```text
   /dw-install      -> install the CLI
   /dw-init         -> initialize or add a wiki and set recall context
   /dw-remember     -> capture an entry (for example personal/react/tanstack:Query Keys)
   /dw-recall       -> search wikis (filter by wiki or folder prefix)
   /dw-lint         -> check entry quality
   /dw-learn        -> propose and draft learnings from a session
   /dw-sync         -> pull upstream changes and push non-drafts for writable wikis
   /dw-forget       -> remove obsolete articles or unregister wikis
   /dw-dream        -> periodic tidy pass
   ```

5. Answer follow-up questions. For a CLI command, run `diffwiki <command> --help` and summarize. For a skill, read its `SKILL.md` and explain.

## Rules

- Never mutate files or configuration. This skill is read-only.
- If `diffwiki` is missing, stop after Step 1 and direct the user to `/dw-install`.
