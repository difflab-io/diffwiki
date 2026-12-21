---
name: dw-forget
description: "Remove diffwiki articles or unregister wikis through the diffwiki CLI. Triggers on \"dw forget\", \"forget this\", \"remove from the wiki\", \"delete article\", \"remove wiki entry\", \"remove wiki\", and \"unregister wiki\". Searches before deleting articles, confirms before mutating, and asks before passing --delete-clone or --force."
---

# dw-forget

Remove obsolete articles with `diffwiki article remove`, or unregister a wiki with `diffwiki remove` when the user asks to remove a wiki.

## Inputs

- Article target: `<slug>`, `<wiki>:<slug>`, `<wiki>/<subpath>:<slug>`, or a topic/title search query.
- Wiki target: an explicit request to remove/unregister wiki `<slug>`.
- Optional `-w, --wiki <slug>`: scope article search and removal to a named wiki.
- Optional `--yes`: skip confirmation when an article request matches one exact slug, or when unregistering a wiki without deleting files.

## Article Removal Steps

1. Resolve the target wiki:
   - If the user passed `<wiki>:<slug>`, `<wiki>/<subpath>:<slug>`, or `-w <wiki>`, use that wiki.
   - Otherwise read `diffwiki config get defaultWiki`. If unset and the current directory has `diffwiki.yaml`, use that repo wiki.
   - If the target wiki is read-only (`writable: false`), stop and explain that read-only wikis cannot be modified.

2. Locate matching articles:
   - If the user gave a topic or partial title, search first:
     ```bash
     diffwiki search query "<query>" -w <wiki>
     ```
   - Show matching `wiki:slug` entries, titles, and paths. If nothing matches, report that and stop.

3. Confirm and remove:
   - Unless `--yes` was passed for a single exact match, ask the user to confirm the target `wiki:slug`.
   - Run the CLI:
     ```bash
     diffwiki article remove "<wiki>:<slug>"
     diffwiki article remove "<slug>"
     ```
   - Report the removed path (`<slug>/index.md`). Note that colocated `<slug>/.meta/` stays intact on disk so source history is never lost.

## Wiki Removal Steps

1. Inspect the wiki with `diffwiki list` and confirm with the user unless `--yes` was passed for an unregister-only removal.
2. Run unregister-only removal by default (never deletes any files on disk):
   ```bash
   diffwiki remove "<slug>" --json
   ```
3. Only if the user explicitly asks to delete the managed clone directory `wikis/<slug>/repo`, pass `--delete-clone`. If `DirtyWikiCloneError` reports uncommitted or unpushed changes, report the dirty/unpushed status and ask for explicit confirmation before passing `--force`:
   ```bash
   diffwiki remove "<slug>" --delete-clone --json
   diffwiki remove "<slug>" --delete-clone --force --json
   ```
4. Report the result. `diffwiki remove` never deletes user-managed local checkouts or `personal`, and leaves wiki files and colocated `.meta/` intact unless `--delete-clone` is explicitly confirmed on a managed clone.

## Rules

- Mutate only through `diffwiki article remove` and `diffwiki remove`. Never run `rm` on wiki files directly.
- Never remove a wiki when the user asked to forget an article.
- Never pass `--delete-clone` or `--force` without explicit user confirmation.
- Never delete `system`-audience transcripts unless the user names `transcripts:<slug>` or wiki `transcripts`.
