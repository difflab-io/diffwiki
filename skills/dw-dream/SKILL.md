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
   diffwiki search query "" -w transcripts       # recent captured transcripts (hidden wiki)
   ```
   Plus browse the entries in scope.

3. **Improve.** Read `references/cycle.md` and `references/technical-writing-guide.md`. Use original source snippets, user requests, and observed validation output. Apply `/simple-english`, keep rewrites terse, avoid walls of text and inline file/class inventories, prefer Mermaid/draw.io diagrams, and take a second pass to shorten further. Do not turn assistant summaries into evidence or infer preferences and causes. Retain the raw packet before rewriting.

4. **Dedupe.** Find near-duplicates with `dw-recall`/`diffwiki search query`. Merge the best content into one canonical entry (update, draft), and mark the superseded one:
   ```bash
   diffwiki article update "<wiki>:<slug>" -b "$(cat /tmp/dw-dep.md)" --status deprecated
   ```
   where the body opens with a one-line pointer to the survivor.

5. **Prune.** Entries that are wrong or obsolete → set `--status deprecated` with a pointer to the replacement (or a note). NEVER `diffwiki article remove` in dream.

6. **Record and report.** For each actual change, preserve newly used raw sources and allocate a `dream-learning` record with `--title` in the affected article's colocated `<slug>/.meta/`. Fill its verbatim `## Context` (with Before/After snippets), conceptual `## Implication`, and readable bottom `## References`. Link both original source histories via carryover `.meta/` links when merging, and call `diffwiki meta deprecate` on any earlier metadata record overturned by the change. Reindex (`diffwiki meta reindex <wiki>`) and report article/record paths, partial failures, and skipped work. No learning record is needed for a no-op check. A dry run writes only its proposal, including the proposed record content.

## Rules
- Reversible only: drafts + deprecations. No deletes, no publishes, no destructive edits without a pointer.
- Never attempt writes on read-only wikis (`writable: false`); list them as skipped.
- Every rewritten or merged entry must follow `references/technical-writing-guide.md` and undergo a second pass to shorten and simplify further.
- Bounded: honor the pass budget; log what was left for next time.
- Preserve links: when deprecating/merging, keep an inline pointer so nothing dangles.
- Prefer fewer, tighter entries — dedupe aggressively, but never lose a real reference.
