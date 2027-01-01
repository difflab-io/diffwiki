# Source Metadata & Provenance

Every Diffwiki article stores its evidence right beside its content under `<slug>/.meta/`. Reviewers can verify **why** an article claims what it claims directly inside a GitHub pull request or in the web UI's dedicated `/<wiki>/<slug>/meta` provenance view.

## Tracked Provenance vs Local Captures

Diffwiki splits `.meta/` into two clear tiers using `.gitignore`:

```text
<wiki-root>/
├── .gitignore
│   ├── **/.meta/local/                       # Git-ignored
│   └── **/.meta/attachments/                 # Git-ignored
└── recipes/
    └── mise-setup/
        ├── index.md                          # Published article
        └── .meta/
            ├── META.md                       # Git-tracked generated index
            ├── records/
            │   └── 20261224-pr-review.md     # Git-tracked learning record
            ├── artifacts/
            │   └── before-after.png          # Git-tracked proof media / reports
            ├── local/
            │   └── records/20261224-ses.md   # Git-ignored local session summary
            └── attachments/
                └── 20261224-ses/raw.jsonl    # Git-ignored raw logs / transcripts
```

- **Git-tracked (`records/`, `artifacts/`, `META.md`):** Self-contained, scannable learning records and supporting screenshots/reports. They travel in `learning/*` and `publish/*` PRs and stay readable at every historical commit SHA.
- **Git-ignored (`local/`, `attachments/`):** Raw session transcripts, full command dumps, and scratch extracts. They never leak into Git history.
- **Invisible to readers' navigation and search:** All `.meta/` files are excluded from sidebar trees, search indexes, knowledge graphs, article linting, and static exports.
- **Survives article deletion:** `diffwiki article remove` deletes only `index.md`, preserving `.meta/` provenance.

## Learning Record Templates

Bundled `category: meta` templates are split by tracking tier:

| Template kind | Stored in | Best for |
| --- | --- | --- |
| `session-learning` | `.meta/records/` (tracked) | Pattern or gotcha discovered during a live session |
| `pr-learning` | `.meta/records/` (tracked) | Verbatim PR/MR or plan-review feedback with Before/After diffs |
| `codebase-learning` | `.meta/records/` (tracked) | Codebase constraint backed by exact `file:lines` snippets |
| `external-source-learning` | `.meta/records/` (tracked) | Distilled recipe from external docs, papers, or blog posts |
| `incident-learning` | `.meta/records/` (tracked) | Debugging or production incident with error evidence and fix |
| `dream-learning` | `.meta/records/` (tracked) | Wiki maintenance consolidation or deprecation by `dw-dream` |
| `session-summary` | `.meta/local/records/` (ignored) | End-of-session digest and raw harness attachments |
| `external-source-extract` | `.meta/local/records/` (ignored) | Raw verbatim web excerpt with retrieval timestamp |

Every Git-tracked record follows a compact four-section layout:

1. **`## Summary`** — 1–2 sentences stating what triggered the learning, plus a 2–5 row source metadata table.
2. **`## Context`** — causal **`Before → Feedback → After`** subsections with verbatim speaker-labeled quotes, focused code diffs, and embedded `../artifacts/<file>` images or reports.
3. **`## Implication`** — reusable principle or recipe distilled from the evidence.
4. **`## References`** — verifiable external URLs, `../artifacts/<file>` links, or relative links to published wiki articles (resolved from `.meta/records/` so the same link works in both GitHub PRs and `/meta`).

## Working with Metadata via CLI

```bash
# Seed META.md manifests across a wiki
diffwiki meta init personal

# Create a new tracked learning record for an article
diffwiki meta new personal:recipes/mise-setup --template pr-learning --title "Pin Bun version in mise"

# Mark an outdated record deprecated without altering its body bytes
diffwiki meta deprecate personal:recipes/mise-setup/.meta/records/20261101-old.md \
  --superseded-by 20261224-pin-bun.md \
  --reason "Replaced by mise 2026 lockfile workflow"

# Rebuild generated META.md indexes
diffwiki meta reindex personal

# Inspect available meta templates
diffwiki templates list --category meta
```

Deprecated records stay immutable (only YAML frontmatter is patched with `status: deprecated`, `deprecated_at`, `deprecated_reason`, and `superseded_by`) and move under `## Deprecated` in `META.md`.

## Viewing Provenance in the Web UI

Open any article and click the provenance icon in the top toolbar (or navigate directly to `/<wiki>/<slug>/meta`):

- Displays all active records newest-first in a continuous stream, followed by deprecated records.
- Includes a nested `ON THIS PAGE` table of contents across records and their subsections.
- Works for published `main`, historical commits (`?rev=<sha>`), and draft branches (`?draft=1`, `?pr=<n>`, `?branch=<ref>`).
- Serves Git-tracked `../artifacts/<file>` images and files directly from the matching Git commit without changing your checkout.
