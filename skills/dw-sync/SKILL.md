---
name: dw-sync
description: "Sync remembered remote diffwiki wikis with their Git remotes. Triggers on \"dw sync\", \"diffwiki sync\", \"sync wiki\", \"push wiki\", and \"pull wiki\". Runs diffwiki pull then diffwiki push across all remote wikis by default (or one wiki with -w), syncing personal drafts to origin/user/<username> without opening a PR unless --pr/--merge/--learning is passed, skips read-only wikis, and reports overlap warnings."
---

# dw-sync

Sync remembered remote wikis with their Git remotes by pulling upstream changes first and pushing writable local changes second. By default, `diffwiki sync` and bare `diffwiki push` sync your personal branch (`user/<username>`) with `origin/user/<username>` and **do not open a pull request** unless `--pr` or `--merge` is passed. Use `--learning <topic>` to push a rolling topic PR (`learning/<topic>`), or `diffwiki draft publish <target>` to publish a single page to `main`.

```mermaid
flowchart TD
  Start["/dw-sync"] --> Pull["diffwiki pull [-w slug] --json"]
  Pull --> Linked{"Linked remote?"}
  Linked -->|"no: SyncNotLinkedError"| AskRepo["Ask user for <owner>/<repo><br/>run diffwiki link <repo> [-w slug] --json"]
  AskRepo --> Pull
  Linked -->|"yes"| PullConflict{"SyncConflictError?"}
  PullConflict -->|"no"| PushMode{"Target mode?"}
  PullConflict -->|"yes, list or META.md"| AutoFix["Merge entries + diffwiki meta reindex <wiki><br/>git -C <repoRoot> add + diffwiki pull -w <wiki> --continue --json"]
  PullConflict -->|"yes, ambiguous prose/code/delete"| AskUser["Show both versions and ask user"]
  AskUser --> AutoFix
  AutoFix --> PushMode
  PushMode -->|"default personal sync"| PushPersonal["diffwiki push [-w slug] --json<br/>(pushes user/<username> only; add --pr/--merge only if requested)"]
  PushMode -->|"topic learning PR"| PushLearning["diffwiki push -w <slug> --learning <topic> [--session id] [--source local] --json"]
  PushMode -->|"single-page publish"| PublishPage["diffwiki draft publish <wiki:slug> [--learning <topic> | --pr <n>] --json"]
  PushPersonal --> PushConflict{"SyncConflictError?"}
  PushConflict -->|"yes"| PullConflict
  PushConflict -->|"no"| Status["diffwiki status [-w slug] --json"]
  PushLearning --> Status
  PublishPage --> Status
  Status --> Report["Report synced branches, PR URLs, overlaps with open learning/* PRs, and skipped wikis"]
```

## Inputs

- Optional `-w, --wiki <slug>`: sync a single wiki instead of all remote wikis. Explicit push on a read-only wiki throws `WikiReadOnlyError`.
- Optional `--learning <topic>`: push changes from the topic's managed worktree onto rolling branch `learning/<topic>` and create or update its open PR (fast-forward-safe; never force-pushes). Optional `--session <id>` and `--source <local|remote|web|cli>` attach structured commit trailers.
- Optional `--pr`: explicitly open or join a PR for `user/<username>` during `diffwiki push` / `diffwiki sync`.
- Optional `--merge`: open/join a PR and squash-merge into `main` when conflict-free (implies `--pr`).
- Optional `--prefer <remote|local|manual>`: select rebase conflict preference (default: `remote`).

## Steps

1. Pull upstream changes for all remote wikis (or `-w <slug>`):
   ```bash
   diffwiki pull --json
   diffwiki pull -w <slug> --json
   ```
   - If the user passed `--prefer <side>`, append `--prefer <side>`.
   - If `SyncNotLinkedError` appears for a targeted wiki, ask the user for their GitHub `<owner>/<repo>` or repository URL, run `diffwiki link <repo> -w <slug> --json`, and rerun `diffwiki pull -w <slug> --json`.

2. Triage rebase conflicts when `SyncConflictError` stops a pull or push:
   - Identify the affected wiki's `repoRoot` from `diffwiki list --json`.
   - For non-contradictory list additions, tag unions, or generated `META.md` index sections, combine both sides, run `diffwiki meta reindex <wiki>`, stage resolved files with `git -C <repoRoot> add <paths>`, and run `diffwiki pull -w <wiki> --continue --json`.
   - For contradictory prose, code blocks, or modify/delete conflicts, show both sides to the user and ask which content to keep. Apply their choice, stage the file, and run `diffwiki pull -w <wiki> --continue --json` (or run `diffwiki pull -w <wiki> --abort --json` if the user cancels).

3. Push eligible changes for writable remote wikis:
   - **Personal draft sync (default, no PR opened):**
     ```bash
     diffwiki push --json
     diffwiki push -w <slug> --json
     ```
     Pass `--pr` only if the user explicitly requested a personal-branch PR, and `--merge` only if the user explicitly asked to merge.
   - **Rolling learning PR push:**
     ```bash
     diffwiki push -w <slug> --learning <topic> [--session "<id>"] [--source local] --json
     ```
     Uses fast-forward-safe fetch/merge retry so human commits on `learning/<topic>` are never overwritten.
   - **Single-page publish (when asked to publish one article):**
     ```bash
     diffwiki draft publish "<wiki>:<slug>" [--learning <topic> | --pr <n> | --branch <ref>] --json
     ```
     Opens a single-page `publish/<slug>` PR containing `<slug>/index.md` and Git-tracked `<slug>/.meta/records/`, merges when rules allow, and reconciles overlapping `learning/*` PRs.

4. Inspect status & overlap warnings (`diffwiki status [-w <slug>] --json`) and report the result:
   - State each synced wiki's branch (`user/<username>` or `learning/<topic>`), whether a PR was created/joined/merged, and any `publish/<slug>` URL.
   - Surface any **overlap warnings** where a locally edited slug also appears in an open `learning/*` PR, plus skipped read-only/local-only wikis.

## Rules

- Do not pass `--pr` or `--merge` unless the user explicitly asks to open or merge a PR.
- Never force-push `learning/*` branches; rely on `diffwiki push --learning <topic>` fast-forward-safe retry.
- Never hardcode a repository name. Always use each wiki's configured `origin` remote.
- Follow `references/technical-writing-guide.md` for all user-facing summaries.
