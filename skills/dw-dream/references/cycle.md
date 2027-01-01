# dw-dream — the maintenance cycle

## Order (each step bounded, each reversible)
1. **Signal** — `diffwiki lint -w <scope>`, open drafts and rolling learning PRs (`diffwiki draft list <wiki> --json`), recent transcripts (`diffwiki search query "" -w transcripts`), and a browse of the scope. Skip read-only wikis (`writable: false`).
2. **Improve** — thin/stale/error entries → research + rewrite → `diffwiki draft update --personal` (or `--learning <topic>` when grooming an open learning PR).

### Improve substeps

For each entry flagged for improvement:

2a. **Read templates and evidence.** Use the effective template path from `diffwiki templates list --json`. Read colocated `<wiki-root>/.meta/` and `<article-dir>/.meta/` manifests and original records through `source-capture.md`. Ignore records with `status: deprecated` as active authority. Preserve human rationale and verbatim raw snippets before rewriting; missing evidence stays missing.

2b. **Writing guide + lint check.** Dispatch `dw-reviewer` with the entry body, the lint findings (from Step 2), and `references/technical-writing-guide.md`. The reviewer checks template conformance, applies `/simple-english` and the five technical writing rules, and performs a second pass to shorten the entry further.

2c. **Correctness validation.** Before dispatching `dw-author`, check that the entry's code examples, CLI commands, and referenced files/APIs are still valid:
   - Run any CLI command shown in the entry that is read-only and safe; if it errors, flag it. Skip commands that modify state or could cause side effects — flag them for manual review instead.
   - Check any file paths referenced still exist.
   - Flag anything that looks stale or broken — note it in the proposal rather than silently rewriting.

2d. **Rewrite (or propose).** Dispatch `dw-author` with the original evidence, template, `references/technical-writing-guide.md`, and observed findings. Apply via `diffwiki draft update "<wiki>:<slug>" --personal` (or `--learning <topic>` if grooming an open learning PR, preserving human-authored commits). For each actual change, allocate a Git-tracked `dream-learning` record via `diffwiki meta new "<wiki>:<slug>" --template dream-learning --title "<short title>" --json` following `references/templates/dream-learning-template.md`; make it self-contained and scannable (compact source table, speaker-labeled verbatim quotes, focused `diff` snippet, conceptual `## Implication`, and real external or published wiki links in `## References` — never pointer stubs or gitignored `.meta/` links). If the rewrite overturns an earlier metadata record, deprecate the old record with `diffwiki meta deprecate --superseded-by <new> --reason "<why>"`. Preserve newly fetched raw excerpts in local `external-source-extract` and distill them into self-contained tracked `external-source-learning` records. Reindex afterward (`diffwiki meta reindex <wiki>`). On partial failure, retain raw inputs and saved article/record paths for retry. In `--dry-run`, put proposed bodies and record content only in the proposal.

3. **Dedupe & PR grooming** — inspect near-duplicates across published pages and open `learning/*` PRs (`diffwiki draft list --json`) → consolidate overlapping drafts (preserving human edits) → deprecate superseded published entries with a pointer. Carry forward the load-bearing quotes, code snippets, and verifiable URLs inline into the survivor's self-contained `dream-learning` record (never leave pointer stubs pointing to another page's `.meta/` folder); keep original histories intact on disk.
4. **Prune** — invalid/obsolete → `diffwiki draft update --status deprecated` + pointer. Never delete.
5. **Report** — before/after lint counts + a change list (including groomed learning PRs) for human review.

## Hard safety rules
- Allowed writes: article draft/deprecation updates via `diffwiki draft update` on writable wikis, discarding duplicate draft-only files via `diffwiki draft discard`, metadata allocation/filling, and reindex. Preserve existing raw records and human-authored commits on open `learning/*` PRs.
- FORBIDDEN in dream: `article remove`, `draft publish`, `--status published`, force-pushing `learning/*`, editing another entry's references away without a replacement, mutating read-only wikis.
- Deprecations must start their body with: `> Superseded by [<survivor>](<path>).`
- Respect the pass budget; surface skipped work rather than silently truncating.

## --dry-run mode

When `--dry-run` is passed:
1. Collect all proposed changes (improvements, dedupes, deprecations, PR grooming) but do not call `diffwiki draft update`, `diffwiki draft discard`, or set any `--status`.
   Do not call dw-learn capture or metadata init/new/reindex. Include actual quoted evidence and proposed learning records in the proposal instead; proposals are not evidence of an applied result.
2. Write the full proposal to `~/.diffwiki/dream/$(date +%Y%m%d-%H%M%S)-proposal.md`.
3. Format the proposal as a markdown document: one section per entry, showing the current body, the proposed body, and the reason.
4. Print: `✓ Dry-run complete. Review your proposals at: ~/.diffwiki/dream/<filename>.md`
5. Stop. No mutations.

## Scheduling
Run manually, or schedule with the `/schedule` skill (e.g. weekly). A scheduled run must still produce only drafts/deprecations and a report — a human reviews before promotion.
