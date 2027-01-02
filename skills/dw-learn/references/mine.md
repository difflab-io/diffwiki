# dw-learn — propose learning candidates, confirm, and draft

Shared back-half for every `dw-learn` mode. Input: verbatim raw session/review metadata records, transcript summary, and source snippets with their locations. Output: user-approved, source-backed `status: draft` entries via `dw-remember`. Read and follow `references/technical-writing-guide.md` and `references/source-capture.md`.

## 1. Extract and filter learning candidates
Select distinct, high-value nuggets supported by actual quotations, code, commands, or human review feedback. Match the article shape (`recipe`, `recipe-with-steps`, `guide`, `reference`) to that evidence:

- **In `session` (default) mode — GENERAL learning only:**
  - Keep **general, reusable learnings**: language/framework patterns, library usage, CLI/tooling recipes, debugging techniques, portable architectural trade-offs, and general agent/writing rules surfaced by human review comments or `.difflab` plan/review feedback.
  - **Exclude repo-specific implementation details:** do NOT propose articles that merely repeat this repository's internal file paths, class names, module wiring, or one-off feature plumbing.
- **Human review & plan feedback priority:** Treat human reviewer comments (made directly on forge PRs/MRs, in `.difflab/reviews/*/REVIEW.md`, or in `.difflab/plans/*/revisions/*.md` `## Feedback`) and explicit user corrections in the session as highest-priority signal for what the user values and wants corrected in future work. Exclude AI-generated review comments.
- Do not infer unstated root causes or fabricate claims. If support is missing, skip the candidate or flag it for `dw-remember --research`.

## 2. Route using real wiki taxonomy and cross-cutting analysis
Read and follow `references/taxonomy-routing.md` (vendored locally in this skill — never assume a fixed folder structure or use legacy `diffwiki collection list`):
1. Discover writable wikis (`diffwiki list --json`) and repo context (`diffwiki context show`). Never target `writable: false`.
2. Inspect each candidate writable wiki's real folder tree (`find "<wiki-path>" -maxdepth 3 -type d -not -path '*/.*' | sort`), relevant `index.md` topic indexes, existing articles (`diffwiki search query "" -w <wiki> --engine native --json`), and open drafts (`diffwiki draft list <wiki> --json`).
3. Route by **conceptual domain** rather than surface CLI keywords. Prefer existing matching folders over inventing new top-level buckets; label any genuinely new folder `(new folder)`.
4. **Detect cross-cutting overlap:** When a learning spans multiple domains (for example, `gh/` CLI mechanics + `testing/verifiability/` evidence publishing + `agent-behavior/` PR reporting rules), do not force it silently into one flat bucket. Either propose **split-and-link pairs** (separate focused drafts with `## See Also` cross-links) or propose the primary conceptual folder alongside explicit `Cross-link:` / `Alt:` destinations in the candidate table.

## 3. Dedupe via `dw-recall` and open learning PRs
For each candidate:
1. Run `dw-recall` (`diffwiki search query "<keywords>"`) to check published articles on `main`.
2. Inspect open drafts and rolling learning PRs on target writable wikis via `diffwiki draft list <wiki> --json`.
3. If an existing published article or open `learning/<topic>` draft already covers the topic, mark the candidate `UPDATE (<wiki>:<slug>)` and attach it to that existing topic rather than creating a duplicate page or duplicate PR.

## 4. Propose candidates upfront (Approval Gate)
Before drafting any templates or calling `dw-remember`, check whether auto-drafting is authorized:
- **Auto-draft authorized** ONLY if `--yes` or `--auto` was passed, OR the user has already granted explicit permission to automatically draft articles.
- **Otherwise (default): STOP and present the proposed candidates to the user:**

```text
Proposed learning candidates:
  #   Action  Target Wiki Path                 Scope              Shape              Cross-Cutting / Alternates                             Title — Summary (Source)
  1a  CREATE  personal/gh                      --personal         recipe             Split-pair w/ 1b; Alt: personal/testing/verifiability  PR Media Attach & Artifacts API — Upload images via gh CLI and PR Artifacts API (session msg #14)
  1b  CREATE  personal/testing/verifiability   --personal         guide              Split-pair w/ 1a; Cross-link: personal/agent-behavior  Publishing PR Verification Reports — Embed screenshots and provenance in PR evidence (.difflab/reviews/...)
  2   UPDATE  team/python/pydantic             --learning python  recipe-with-steps  None (matches existing team/python/pydantic)           Custom Validators — Validate cross-field constraints in v2 (.difflab/reviews/...)
  3   CREATE  personal/agent-behavior          --personal         guide              Alt: personal/agent-skills                             Diagram-First Plans — Prefer Mermaid diagrams over prose (.difflab/plans/.../revisions/1.md)
```

Ask the user to:
1. **Select** one or more candidates (e.g. `1a, 1b, 3`, `all`, or `none`),
2. **Adjust** any proposed target wiki/folder path, cross-cutting split vs single-article placement, or draft scope (`--personal` vs `--learning <topic>`), and
3. **Propose additional specific topics** they want captured from the session.

Wait for the user's reply. If the user adds custom topics or changes a target path, incorporate those selections before proceeding.

## 5. Draft approved candidates (and push topic PRs when scoped to `--learning`)
For each approved candidate (and any user-added topic):
- **Local/personal drafts (`--personal`):** Author via `dw-remember` or `diffwiki draft create|update "<wiki[/subpath]>:<target>" --personal`. Commits stay on `user/<username>` without opening a learning PR.
- **Shared rolling topic PRs (`--learning <topic>`):** Author into the topic's managed worktree via `diffwiki draft create|update "<wiki[/subpath]>:<target>" --learning <topic>`. Read existing edits on that branch first and preserve any human-authored commits — never force-push or clobber human edits.
- **Commit Git-tracked learning records:** Allocate and fill the matching tracked `category: meta` template (`session-learning`, `pr-learning`, `codebase-learning`, `external-source-learning`, `incident-learning`) under `<slug>/.meta/records/` with a descriptive `--title`, following `references/source-capture.md` and `references/templates/<shape>-template.md`. Every tracked record must be **self-contained and scannable**: compact source table (≤5 rows), speaker-labeled blockquotes (≤4 turns), `file:lines` + focused `diff` or real-language fences (≤20 lines), conceptual `## Implication` (never an article list), real external/PR/commit URLs or published wiki links in `## References` (never link `.meta/local/`, `.meta/attachments/`, or other wikis), and `diffwiki meta deprecate` whenever an UPDATE overturns earlier guidance. Keep raw session transcripts and binary attachments in `.meta/local/` or `.meta/attachments/` (Git-ignored).
- **Push rolling learning PRs (for `--learning <topic>` candidates on remote wikis):** After drafting all approved candidates in a topic and running `diffwiki meta reindex <wiki>`, push with structured commit trailers:
  ```bash
  diffwiki push -w <wiki> --learning <topic> --session "<session-id>" --source local --json
  ```
- Ensure `dw-author` and `dw-reviewer` follow `references/technical-writing-guide.md`:
  1. Use `/simple-english` (simple language, short sentences, unambiguous domain diction).
  2. Keep artifacts as terse as possible.
  3. Avoid walls of text.
  4. Avoid inline file/class references and historical inventories in prose (use appendix summary tables at the end only if needed).
  5. Prefer Mermaid or draw.io diagrams where a diagram explains the architecture, workflow, or process; omit redundant prose when the diagram is complete.
  - Always take a second pass to shorten and simplify further.
- Cap a single batch pass at ~8 drafts unless the user selected more.

## 6. Summarize and lint
List the transcript and metadata records captured, the drafts created/updated (with their target wiki paths and `--personal` vs `--learning <topic>` PR URLs), then run `diffwiki lint -w <touched wikis>` and report health.
