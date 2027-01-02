---
name: dw-dream
description: Periodically improve, dedupe, and prune the diffwiki. Triggers on "dw dream", "tidy the wiki", "improve the wiki", "prune the wiki", "wiki maintenance". Safe-by-default — leaves drafts/deprecations for review, never deletes, never auto-publishes. Run manually or on a schedule.
---

# dw-dream

Maintain the whole wiki in a bounded pass. Read `references/cycle.md`, `references/source-capture.md`, and `references/technical-writing-guide.md`. Article writes use the CLI and remain drafts/deprecations (skip read-only wikis where `writable: false`). Source records are allocated through the CLI and filled as Markdown. Never delete articles or metadata, and never publish automatically.

## Steps

1. **Scope + budget.** Default to `-w all` (writable wikis only); allow a single wiki. Cap the pass (e.g. up to N improvements + N merges); report anything skipped (including read-only wikis). If `--dry-run` is passed, write all proposals to `~/.diffwiki/dream/<YYYYMMDD-HHMMSS>-proposal.md` instead of calling the CLI — print the path and stop after reporting.

2. **Gather signal.** Outside dry-run mode, optionally run `/dw-learn` first. Read the colocated `<wiki-root>/.meta/` and `<article-dir>/.meta/` records and their original evidence (ignoring `status: deprecated` records as active authority), then:
   ```bash
   diffwiki lint -w <scope>                      # structural debt: budgets, refs, drafts, leaks
   diffwiki draft list <wiki> --json             # open personal drafts and rolling learning/* PRs
   diffwiki search query "" -w transcripts       # recent captured transcripts (hidden wiki)
   ```
   Plus browse the entries in scope.

3. **Improve.** Read `references/cycle.md` and `references/technical-writing-guide.md`. Use original source snippets, user requests, and observed validation output. Apply `/simple-english`, keep rewrites terse, avoid walls of text and inline file/class inventories, prefer Mermaid/draw.io diagrams, and take a second pass to shorten further. Do not turn assistant summaries into evidence or infer preferences and causes. Retain the raw packet before rewriting. Write improvements via `diffwiki draft update "<wiki>:<slug>" --personal` (or `--learning <topic>` when grooming an open learning PR; preserve human-authored commits).

4. **Dedupe & groom open learning PRs.** Find near-duplicates across published pages and open `learning/*` PRs with `dw-recall`/`diffwiki search query` and `diffwiki draft list`. Consolidate overlapping open learning drafts into one canonical topic/entry (discarding redundant draft files with `diffwiki draft discard "<wiki>:<slug>" --learning <topic>` if needed), merge the best content into one canonical draft, and mark any superseded published page:
   ```bash
   diffwiki draft update "<wiki>:<slug>" --personal -b "$(cat /tmp/dw-dep.md)" --status deprecated
   ```
   where the body opens with a one-line pointer to the survivor.

5. **Prune.** Entries that are wrong or obsolete → draft a deprecation (`diffwiki draft update --status deprecated`) with a pointer to the replacement (or a note). NEVER `diffwiki article remove` or `diffwiki draft publish` in dream.

6. **Record and report.** For each actual change, preserve newly used raw sources and allocate a Git-tracked `dream-learning` record with `--title` in the affected article's colocated `<slug>/.meta/records/`. Fill its verbatim `## Context` (with Before/After snippets), conceptual `## Implication`, and readable bottom `## References`. Link both original source histories via carryover `.meta/` links when merging, and call `diffwiki meta deprecate` on any earlier metadata record overturned by the change. Reindex (`diffwiki meta reindex <wiki>`) and report article/record paths, groomed open PRs, partial failures, and skipped work. No learning record is needed for a no-op check. A dry run writes only its proposal, including the proposed record content.

## Rules
- Reversible only: drafts + deprecations. No deletes, no auto-publishes (`diffwiki draft publish` is forbidden), no force-pushing open `learning/*` PRs, and no destructive edits without a pointer.
- Never attempt writes on read-only wikis (`writable: false`); list them as skipped.
- Every rewritten or merged entry must follow `references/technical-writing-guide.md` and undergo a second pass to shorten and simplify further.
- Bounded: honor the pass budget; log what was left for next time.
- Preserve links: when deprecating/merging, keep an inline pointer so nothing dangles.
- Prefer fewer, tighter entries — dedupe aggressively, but never lose a real reference.
