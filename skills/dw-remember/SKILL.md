---
name: dw-remember
description: Create or update diffwiki knowledge. Triggers on "dw remember", "remember this", "add to the wiki", "capture this", "save a recipe/guide". Routes to a writable wiki and topic folder by subject, picks the right template shape, writes a draft, and shows it. Accepts --research to gather references first.
---

# dw-remember

Turn one piece of knowledge into one tight, template-conformant diffwiki draft. Write articles through the CLI. Fill source-record Markdown directly after CLI allocation; see `references/source-capture.md`. Read and follow `references/technical-writing-guide.md` (and invoke `/simple-english`) for all article writing.

## Inputs
- The knowledge to capture (from the user or a calling agent).
- `--research` / "research first" → gather references before authoring.
- Whether this is a NEW entry or an UPDATE to an existing one.

## Steps

1. **Clarify the memory.** If the user was vague, ask one question: what exactly should be captured, and is it new or an update? If a calling agent invoked you, use the payload as-is.

2. **Route** (see `references/taxonomy-routing.md` and `references/routing.md`). Discover writable wikis (`diffwiki list --json` + `diffwiki context show`), inspect each candidate wiki's real folder tree, topic `index.md` files, existing articles (`diffwiki search query "" -w <wiki> --engine native --json`), and open drafts (`diffwiki draft list <wiki> --json`). Route by **conceptual domain** rather than surface CLI keywords. Never route writes to a read-only wiki (`writable: false`). If the knowledge spans multiple domains, surface the overlap upfront—propose splitting into linked entries or choosing a primary domain with cross-links and alternate folders—and **always show the proposed target wiki path** (`<wiki>[/<subpath>]:<Title>`) for confirmation when ambiguous.

3. **Preserve inputs and pick the template.** Read `references/source-capture.md` and retain the raw input packet before summarizing. On UPDATE, read the existing `<slug>/index.md` and its colocated `<slug>/.meta/` (and `<wiki-root>/.meta/`) records, ignoring `status: deprecated` records as active authority. Discover article shapes with `diffwiki templates list --json`; use the effective template `path` (see `references/templates.md`). If the list is empty, run `diffwiki templates init`.

4. **Research (if asked).** Dispatch the `dw-researcher` agent with the topic and shape; collect its verified reference list + facts.

5. **Author.** Read `references/technical-writing-guide.md` and dispatch the `dw-author` agent with: the target shape, the template path, `references/technical-writing-guide.md`, the source knowledge, and any research. The author applies `/simple-english`, keeps the artifact terse, avoids walls of text and inline file/class inventories, prefers Mermaid/draw.io diagrams, and takes a mandatory second pass to shorten and simplify further. It returns a complete article (frontmatter + body). If it returns `BLOCKED:`, resolve the blocker (usually: split into two entries, or get references) and retry.

6. **Write as a draft.** Extract the body (content after the closing `---` of the frontmatter) from the agent's output. `<Title>` is a short human-readable phrase in Title Case (e.g. `Query Invalidation`) — NEVER a path or slug; the CLI slugifies the filename and keeps the leaf title in frontmatter. Read the suggested tags from the agent's frontmatter. Write to the user's personal branch (`--personal`, the default) unless explicitly directed to target a rolling learning topic (`--learning <topic>`):
   NEW:
   ```bash
   diffwiki draft create "<wiki[/subpath]>:<Title>" --personal -b "$(cat /tmp/dw-body.md)" -t "<tag1>,<tag2>"
   ```
   UPDATE (target is `wiki[/subpath]:slug`):
   ```bash
   diffwiki draft update "<wiki[/subpath]>:<slug>" --personal -b "$(cat /tmp/dw-body.md)" -t "<tag1>,<tag2>"
   ```
   Tags: the shape tag + topic tags from the agent's frontmatter; NEVER `diffwiki-template`.

7. **Capture sources, deprecate overturned guidance, then tighten.** Use the exact saved article path (`<slug>/index.md`) to allocate and fill the matching `category: meta` template (`session-learning`, `pr-learning`, `external-source-learning`, `codebase-learning`, `incident-learning` — Git-tracked in `.meta/records/` — or local-only `session-summary` / `external-source-extract` in `.meta/local/records/`) with a descriptive `--title`, following `references/source-capture.md` and `references/templates/<shape>-template.md`. Make every Git-tracked record self-contained and scannable: include the compact source table, speaker-labeled blockquotes (≤4 turns), `file:lines` + focused `diff` or real-language fences (≤20 lines), conceptual `## Implication`, and real verifiable URLs or published wiki links in `## References` (never link `.meta/local/`, `.meta/attachments/`, or other wikis). If the update overturns an earlier metadata record, mark the old record deprecated with `diffwiki meta deprecate --superseded-by <new> --reason "<why>"`. Run `diffwiki lint -w <wiki>`. If the entry has any ✖, dispatch `dw-reviewer` (which enforces `references/technical-writing-guide.md` and a second shortening pass), update the draft (`diffwiki draft update`), and re-run lint (max 2 passes). Tighten only article prose, never raw source records. Reindex (`diffwiki meta reindex <wiki>`) and report the source paths with the draft. If capture fails, keep the packet and saved article path for retry.

8. **Show it (direct invocation only).** If a human invoked this skill directly (not another agent), print the drafted entry and its target wiki path (`<wiki>[/<subpath>]`) so they can review: `diffwiki draft edit "<wiki[/subpath]>:<slug>" --editor cat` OR read and print the file. State that it is a **personal draft** on `user/<username>` and how to publish it as a single-page PR (`diffwiki draft publish "<wiki[/subpath]>:<slug>"`) or sync personal drafts to `origin/user/<username>` (`diffwiki sync -w <wiki>`).

## Rules
- Every entry ships as a draft on `user/<username>` (`--personal`) unless explicitly routed to `--learning <topic>`. Promotion to `main` via `diffwiki draft publish` is a separate, human/reviewer act.
- Never write to a read-only wiki (`writable: false`); route to a writable wiki instead or inform the user.
- Follow `references/technical-writing-guide.md` on every draft and update: invoke `/simple-english`, keep artifacts terse, avoid walls of text and inline file/class lists, prefer diagrams, and always take a second pass to shorten further.
- Do not edit article frontmatter directly. Use CLI flags for the saved article. The author's returned frontmatter supplies suggested values; source-record Markdown follows `references/source-capture.md`.
- One entry per invocation. If the knowledge spans shapes, create multiple entries and link them.
- Keep it tight: the author/reviewer agents enforce the budget; do not pad.
