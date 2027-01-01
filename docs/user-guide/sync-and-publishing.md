# Sync, Drafts & Publishing

Diffwiki separates **published articles** (`main`) from **unpublished drafts** (`user/<username>` and `learning/<topic>`). This lets humans work privately, lets agents batch related learnings into reviewable pull requests, and lets you publish a single finished page without waiting for unrelated drafts.

## Branch Model

```mermaid
flowchart TD
  Main["origin/main (published truth)"]
  Personal["user/<username> (personal + local agent drafts)"]
  Learning["learning/<topic> (shared rolling agent PR)"]
  Publish["publish/<slug> (ephemeral single-page PR)"]

  Main -->|"diffwiki pull (rebase)"| Personal
  Personal -->|"diffwiki push / sync (no PR)"| PersonalRemote["origin/user/<username>"]
  Personal -->|"diffwiki draft publish"| Publish
  Learning -->|"diffwiki push --learning <topic>"| LearningPR["Rolling PR -> main"]
  Learning -->|"diffwiki draft publish --learning/--pr"| Publish
  Publish -->|"squash-merge"| Main
  Main -->|"auto-reconcile"| Learning
  Main -->|"auto-rebase"| Personal
```

| Branch pattern | Purpose | Rebase / Force-push | PR created by default? |
| --- | --- | --- | --- |
| `main` | Published articles and Git version history | Protected (no force-push, no delete) | — |
| `user/<username>` | Personal edits and local agent drafts | Rebased onto `origin/main` via `--force-with-lease` | No (pass `--pr` to opt in) |
| `learning/<topic>` | Topic-isolated rolling agent learnings | Append-only fast-forward + merge from `origin/main` (never force-pushed) | Yes (one rolling PR per topic) |
| `publish/<slug>` | Ephemeral single-page publish branch | Created from `origin/main`, deleted after merge | Yes (squash-merged when checks allow) |

## Targeting Drafts (`DraftSelector`)

Every `diffwiki draft` command accepts one mutually exclusive selector flag:

- `--personal` *(default)* — targets your personal `user/<username>` branch. Local agent sessions also draft here unless pointed at a shared learning topic.
- `--learning <topic>` — targets the shared `learning/<topic>` branch in an isolated managed worktree (your main checkout is never disturbed).
- `--pr <number>` — targets an exact open pull request by number. Use this when two PRs modify the same slug.
- `--branch <ref>` — targets an explicit Git branch name.

## Daily Workflows

### 1. Personal Drafts and Sync

```bash
# Create or update a personal draft (defaults to --personal on user/<username>)
diffwiki draft create "eng/recipes:cache-keys" --title "Cache Keys" -b "# Cache Keys" --commit
diffwiki draft update "eng/recipes:cache-keys" -b "# Cache Keys\n\nInclude schema version." --commit

# Inspect all personal drafts, open learning PRs, and overlap warnings
diffwiki draft list eng --fetch

# Sync personal branch with origin/user/<username> (no PR opened)
diffwiki sync -w eng
```

If you want to open or merge a PR for your entire personal branch, pass `--pr` (and optionally `--merge`).

### 2. Rolling Learning Pull Requests

Agents or teammates can append commits to a shared topic branch without overwriting human edits:

```bash
# Write directly to learning/recipes and push to its rolling PR
diffwiki draft update "eng/recipes:setup" --learning recipes -b "# Setup\n\nUpdated steps."

# Or push selected paths from a session with Diffwiki commit trailers
diffwiki push -w eng --learning recipes --session ses-123 --source local --path recipes/setup
```

If a human has committed to `learning/<topic>` since your last fetch, Diffwiki fetches and rebases only your new local commit onto the remote branch before pushing — never force-pushing shared history.

### 3. Single-Page Publishing

Publish one page without landing unrelated WIP drafts from the same branch:

```bash
# Publish from your personal branch
diffwiki draft publish "eng/recipes:setup" --personal

# Publish from a specific open learning PR (disambiguates overlapping PRs)
diffwiki draft publish "eng/recipes:setup" --pr 42
```

When you publish a single page:

1. Diffwiki extracts only `<slug>/` (including `<slug>/index.md`, `<slug>/.meta/records/`, and `<slug>/.meta/artifacts/`) onto a clean `publish/<slug>` branch off `origin/main`.
2. Diffwiki warns if the published page links to unpublished draft pages.
3. If repository rules allow instant merge, Diffwiki squash-merges `publish/<slug>` into `main`; if reviews are required, it returns `pending-review` with the PR URL.
4. After merge, Diffwiki reconciles every open `learning/*` PR touching `<slug>` (dropping `<slug>` from its diff while keeping other topic edits, or closing the PR if empty) and rebases your `user/<username>` branch onto `origin/main`. Other users' `user/*` branches are never modified remotely; they are flagged `outOfDate` on next status check.

### 4. Discarding a Draft

```bash
# Revert a page back to main on a learning PR (auto-closes PR if no other diffs remain)
diffwiki draft discard "eng/recipes:setup" --learning recipes

# Delete a draft article completely from a draft branch
diffwiki draft delete "eng/recipes:scratch" --personal
```

### 5. Version History

Inspect any page's rename-safe history and historical provenance without changing your local checkout:

```bash
diffwiki article history "eng/recipes:setup"
diffwiki article history "eng/recipes:setup" --sha abc1234
```

## Recommended GitHub Rulesets & `CODEOWNERS`

For shared team wikis on GitHub, configure three branch Rulesets:

| Target pattern | Recommended Rules | Avoid |
| --- | --- | --- |
| `main` (`~DEFAULT_BRANCH`) | Block force pushes, Restrict deletions, Require PRs (0 approvals for solo auto-merge; ≥1 + `CODEOWNERS` for team review) | `Require signed commits` unless every contributor signs commits |
| `learning/**` | Block force pushes, Restrict deletions | `Require linear history` (blocks forward reconciliation merges from `origin/main`) |
| `user/**` | None restricting force-push | `Block force pushes` (breaks `user/<username>` `--force-with-lease` rebases) |

Add `.github/CODEOWNERS` (for example `recipes/** @acme/platform`) to route topic reviews automatically.
