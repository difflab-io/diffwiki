# Taxonomy-aware and cross-cutting wiki routing

Route every learning candidate by inspecting the **actual folder taxonomy of active writable wikis** and matching by **conceptual domain** rather than surface CLI tool keywords. Never target a read-only wiki (`writable: false`) and never assume a fixed folder structure without checking what exists on disk.

## 1. Discover writable wikis and active context (v2 CLI)

Run these commands first (never use legacy `diffwiki collection list`):

```bash
diffwiki list --json          # slugs, titles, source kind, path on disk, writable state
diffwiki context show         # current repo diffwiki.yaml context.wikis and paths (if any)
```

- Keep only targets where `writable: true`. Read-only remote wikis can be searched and read, never written.
- When `diffwiki.yaml` sets `context.wikis`, prefer writable wikis from that set for repo- or team-relevant topics, and use the user's writable `personal` (or `defaultWiki`) wiki for general reusable knowledge.

## 2. Inspect real wiki taxonomy before proposing paths

For every candidate writable wiki, inspect its real folder tree, existing articles, and open drafts before picking a destination:

```bash
# 1. Inspect existing directories and topic index pages on disk (using `path` from `diffwiki list --json`)
find "<wiki-path>" -maxdepth 3 -type d -not -path '*/.*' | sort

# 2. List existing published articles, folders, and tags (note: --engine native is required for empty-query listing)
diffwiki search query "" -w <wiki> --engine native --json

# 3. Inspect in-flight personal drafts and rolling learning/<topic> PRs so new drafts join existing folders/topics
diffwiki draft list <wiki> --json
```

- Read top-level or relevant subfolder `index.md` files when present so your placement matches the wiki's established taxonomy (for example `agent-behavior/`, `agent-skills/`, `testing/verifiability/`, `gh/`, `typescript/`, `llm/`).
- Prefer placing new knowledge inside an **existing matching folder** rather than inventing a synonymous top-level folder (for example, do not invent `personal/ai/agents` if the wiki already organizes agent rules under `personal/agent-behavior/` and `personal/agent-skills/`).
- Only propose a new folder when no existing folder fits, and mark it `(new folder)` explicitly for user confirmation.

## 3. Route by conceptual domain, not surface keywords

Do not route solely by the CLI binary or tool name mentioned in a snippet. Ask **what durable capability or rule** the knowledge governs:

- **Tool/CLI mechanics** (flags, API endpoints, command recipes) -> the tool's domain folder (e.g., `personal/gh/`).
- **Verification, testing, or evidence rules** (artifact quality, test structure, screenshot rules) -> the testing/verification folder (e.g., `personal/testing/verifiability/`).
- **Agent operating rules or workflow habits** (how agents report, escalate, or structure PRs) -> the agent behavior folder (e.g., `personal/agent-behavior/`).
- **Shared team or org conventions** -> a writable shared/team wiki from `context.wikis` (with `--learning <topic>` when pushing to a rolling PR), rather than burying team policy in `personal`.
- **Repo-specific architecture or setup** (in `dw-remember` or `dw-learn repo`, not `dw-learn session`) -> the repo's own writable wiki.

## 4. Handle cross-cutting knowledge explicitly

Never silently force a multi-domain learning into one flat bucket. When a learning spans two or more domains in the wiki's taxonomy (for example, attaching verification screenshots and publishing structured PR verification reports via `gh pr edit --attach` + the PR Artifacts API spans `gh/`, `testing/verifiability/`, and `agent-behavior/`), choose the cleanest option and surface it upfront:

1. **Split and link (preferred when each slice is independently reusable):** Propose separate focused drafts in their owning domains (e.g., a concise CLI recipe in `personal/gh/` + a verification publishing rule in `personal/testing/verifiability/` or `personal/agent-behavior/`) and cross-link them in `## See Also`.
2. **Primary domain + cross-links:** Place the entry in the domain that owns the primary concept, tag it clearly, and note which secondary domains/pages should link to it (`Cross-link: personal/agent-behavior, personal/testing/verifiability`).
3. **Ambiguous fit:** List the top 2–3 plausible existing folders as alternates (`Alt: personal/testing/verifiability, personal/agent-behavior`) and ask the user once before drafting.

## 5. Target syntax and directory-per-article layout

The article **title** is a short human-readable phrase in Title Case — **never a path or slug**:

- Good: `PR Media Attachments`, `Verification Report Publishing`, `Query Invalidation`
- Bad: `gh/pr-media-attachments`, `query-invalidation`

Write drafts using the v2 `diffwiki draft` CLI (not legacy `article create --status draft`):

```bash
# Personal draft on user/<username> (default)
diffwiki draft create "<wiki>/<subpath>:<Human Title>" --personal -b "$(cat /tmp/dw-body.md)" -t "<shape>,<tag1>,<tag2>"

# Rolling learning PR on learning/<topic>
diffwiki draft create "<wiki>/<subpath>:<Human Title>" --learning <topic> -b "$(cat /tmp/dw-body.md)" -t "<shape>,<tag1>,<tag2>"
```

The CLI writes a directory-per-article entry at `<wiki-path>/<subpath>/<slug>/index.md` (with colocated `<slug>/.meta/` records) and sets the clean leaf title in frontmatter.
