---
name: dw-lint
description: Lint diffwiki entries against the template rules. Triggers on "dw lint", "lint the wiki", "check the wiki", "lint this wiki". Defaults to the current wiki; -w current|all|<slugs> or natural language ("lint everything") selects scope. Offers to tighten failures via dw-reviewer.
---

# dw-lint

Run `diffwiki lint` and, on failures, offer to fix using `dw-reviewer` and `references/technical-writing-guide.md`.

## Steps

1. **Resolve scope.** From the flag `--wiki|-w` or natural language:
   - `current` (default) — the cwd's wiki (or `defaultWiki`).
   - `all` / "everything" / "all wikis" — every registered wiki.
   - one or more slugs / "the personal wiki" → comma-separated list (optional `--prefix <folder>` to narrow to a topic folder inside a wiki).

2. **Lint.**
   ```bash
   diffwiki lint -w <current|all|a,b,c> [--prefix <folder>]
   ```
   It prints `✓`/`!`/`✖` per file and a summary; exit is non-zero when any ✖ exists.

3. **Summarize.** Group findings by file. Lead with ✖ errors (must fix), then ! warnings. If everything is ✓, say so and stop.

4. **Offer to fix (only if there are ✖).** Ask whether to tighten now. Skip read-only wikis (`writable: false`) and note them to the user. If yes, read `references/technical-writing-guide.md` and, for each writable file with an error, dispatch the `dw-reviewer` agent with the file path, its findings, and `references/technical-writing-guide.md` (which invokes `/simple-english`, enforces the five writing rules, and requires a second pass to shorten further). Take the tightened body and apply it as a personal draft:
   ```bash
   diffwiki draft update "<wiki>:<slug>" --personal -b "$(cat /tmp/dw-fix.md)"
   ```
   Re-run `diffwiki lint` on those files to confirm they are clean. Leave promotion to `main` (`diffwiki draft publish`) as a separate human step.

## Rules
- Reporting is read-only; fixing is opt-in and always leaves entries as drafts.
- Never attempt edits on read-only wikis (`writable: false`).
- All tightened prose must follow `references/technical-writing-guide.md` (`/simple-english`, terse artifacts, no walls of text, no inline file/class inventories, diagrams where appropriate, and a second shortening pass).
- Never auto-promote to `published`.
- For `all`, warn if the run is large and offer to scope down first.
