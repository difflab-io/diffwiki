---
name: dw-sync
description: "Sync remembered remote diffwiki wikis with their Git remotes. Triggers on \"dw sync\", \"diffwiki sync\", \"sync wiki\", \"push wiki\", and \"pull wiki\". Runs diffwiki pull then diffwiki push across all remote wikis by default (or one wiki with -w), skips read-only wikis on push, excludes drafts by default, and never merges unless asked."
---

# dw-sync

Sync remembered remote wikis with their Git remotes by pulling upstream changes first and pushing writable local changes second. Without `-w`, `pull`, `push`, and `sync` operate across all remote wikis (read-only and local-only wikis are skipped cleanly during batch push).

```mermaid
flowchart TD
  Start["/dw-sync"] --> Pull["diffwiki pull [-w slug] --json"]
  Pull --> Linked{"Linked remote?"}
  Linked -->|"no: SyncNotLinkedError"| AskRepo["Ask user for <owner>/<repo><br/>run diffwiki link <repo> [-w slug] --json"]
  AskRepo --> Pull
  Linked -->|"yes"| PullConflict{"SyncConflictError?"}
  PullConflict -->|"no"| Push["diffwiki push [-w slug] --json<br/>(add --merge or --include-drafts only if requested)"]
  PullConflict -->|"yes, list or META.md"| AutoFix["Merge entries + diffwiki meta reindex <wiki><br/>git -C <repoRoot> add + diffwiki pull -w <wiki> --continue --json"]
  PullConflict -->|"yes, ambiguous prose/code/delete"| AskUser["Show both versions and ask user"]
  AskUser --> AutoFix
  AutoFix --> Push
  Push --> PushConflict{"SyncConflictError?"}
  PushConflict -->|"yes"| PullConflict
  PushConflict -->|"no"| Report["Report synced wikis, skipped read-only/local wikis, PR URLs, and excluded drafts"]
```

## Inputs

- Optional `-w, --wiki <slug>`: sync a single wiki instead of all remote wikis. Explicit push on a read-only wiki throws `WikiReadOnlyError`.
- Optional `--merge`: squash-merge open pull requests into `main` when conflict-free.
- Optional `--include-drafts`: include `status: draft` articles in pushed commits.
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

3. Push eligible changes for writable remote wikis and create or join open pull requests:
   ```bash
   diffwiki push --json
   diffwiki push -w <slug> --json
   ```
   - Pass `--include-drafts` only when the user asked to publish or sync drafts.
   - Pass `--merge` only when the user asked to merge in prose or passed `--merge`.
   - Batch `push` pushes only writable remote wikis with local changes and reports read-only or local-only wikis as skipped.
   - Repeated syncs push to `origin/user/<username>` and join the existing open pull request (`prCreated: false`). A new pull request opens only when none is open (`prCreated: true`).

4. Report the result:
   - State each synced wiki's branch, pull request URL, and whether the pull request was created or joined.
   - State whether each pull request merged into `main`.
   - List skipped read-only/local-only wikis and any draft files kept local (`excludedDrafts`).

## Rules

- Do not pass `--merge` unless the user asks to merge in prose or passes `--merge`.
- Do not pass `--include-drafts` unless the user asks to include drafts.
- Never hardcode a repository name. Always use each wiki's configured `origin` remote.
- Follow `references/technical-writing-guide.md` for all user-facing summaries.
