---
title: 'Git-Native Wiki Sync, Topic-Isolated Learning PRs, Single-Page Publishing, and Versioned Metadata'
status: accepted
deciders: 'Siddharth Kapoor (Difflab)'
date: '2026-12-24'
---

# ADR-0001: Git-Native Wiki Sync, Topic-Isolated Learning PRs, Single-Page Publishing, and Versioned Metadata

## Context and Problem Statement

Diffwiki (`v0.27.0` / `v0.27.1`) ships first-class Git wikis (`wikis.json` v2, single-path `diffwiki.yaml`), directory-per-article storage (`<slug>/index.md` + `<slug>/.meta/`), a Hono API (`WikiService`, `SearchService`, `HealthService`), and `ForgeAdapter.canPush()`. Sync still relies on one `user/<username>` branch per wiki that excludes `status: draft` and `.meta/`, `apps/wiki` is read-only for articles, `dw-learn` writes local drafts only, and package manifests remain MIT.

Diffwiki needs one Git-backed sync, edit, and publish model for both an **Apache-2.0** OSS tool and a **Difflab** hosted product. Doing nothing leaves agent learnings stuck as local files, blocks single-page web/desktop publishing, and strips `.meta/` provenance from Git history.

## Decision Drivers

- **Published by default:** Default UI shows `main` only; drafts stay hidden unless opened.
- **Topic-isolated rolling PRs:** Local `dw-learn` and remote Difflab sessions push to `learning/<topic>` PRs targeting `main`, mergeable by topic.
- **Single-page publishing:** Local, desktop, and web UIs publish one page at a time via `publish/<slug>` PRs.
- **Direct system-draft triage:** Published-page edits default to `user/<username>`; any authorized contributor edits, discards, or selectively publishes articles directly on `learning/<topic>` without copying to a personal branch.
- **Human edit safety:** Agents append commits to `learning/<topic>` without force-pushing over or rewriting human edits.
- **Versioned provenance:** Structured `.meta/records/*.md` commit in Git for PR review and historical page views; raw session transcripts stay outside Git for future Difflab sync.
- **Safe Git-URL sharing:** Shared URLs block unauthorized branch creation across local CLI, Git hosts, and hosted GitHub Apps.
- **Compatibility and licensing:** Works on Git < 2.38 (local `git 2.35.1`) and ships under **Apache-2.0** (matching `@cloudvoyant/helical-*`).

## Considered Options

### Option 1: Persistent mutable `drafts` branch overlay

```mermaid
flowchart LR
  Agent["dw-learn / Remote session"] --> Topic["learning/topic PR"]
  Topic -->|"auto-merge"| Drafts["drafts (mutable branch)"]
  Human["Human edit"] -->|"commit"| Drafts
  Main["main (published)"] -.->|"overlay"| View["Draft View"]
  Drafts -.->|"overlay"| View
  Drafts -->|"copy 1 file + back-sync"| Main
```

#### Pros

- One real Git branch (`drafts`) can be checked out locally in any editor.
- Familiar staging-over-production mental model.

#### Cons

- Merging `learning/<topic>` into `drafts` closes PRs before `main` review.
- Single-page copies to `main` break merge bases and shadow `main` unless atomically back-synced.
- Naive overlays resurrect deleted/renamed pages; true three-way overlays need `git merge-tree --write-tree` (Git >= 2.38).
- Shared mutable `drafts` causes constant push contention.

### Option 2: Throw-away integration branch (`preview/drafts`) with routed edits (`gitworkflows` `seen`)

```mermaid
flowchart LR
  Main["main (published)"] --> Rebuild["Bot / CI rebuild"]
  L1["learning/topic PR"] --> Rebuild
  U1["user/alice PR"] --> Rebuild
  Rebuild -->|"force-update (read-only)"| Preview["preview/drafts"]
  Human["Human clicks Edit"] -->|"routed commit"| L1
  L1 -->|"merge PR"| Main
```

#### Pros

- Follows Git's canonical `seen` pattern: zero merge-base drift and `main`-targeted PR reviews.
- Exposes one combined Git ref for staging previews.

#### Cons

- Needs CI/webhook rebuild automation plus Rulesets blocking pushes to `preview/drafts`.
- Adds complexity when the default UI hides drafts anyway.
- Cross-PR conflicts on the same file block combined rebuilds.

### Option 3: Trunk-based `status: draft` on `main` with rolling `learning/<topic>` intake PRs

```mermaid
flowchart LR
  Agent["dw-learn / Remote session"] --> L1["learning/topic PR (status: draft)"]
  HumanPR["Human PR edit"] --> L1
  L1 -->|"merge PR"| Main["main (published + status: draft)"]
  HumanMain["Human local edit"] --> Main
  Main -->|"drop status: draft"| Pub["Published View / Export"]
```

#### Pros

- Simplest branch graph; single-page publish is a 1-line frontmatter flip.
- Reuses existing `status: draft` static-export filters.

#### Cons

- Requires weak or bypassed branch protection on `main` for direct edits and 1-line frontmatter publishes; strict PR protection erases its main simplicity advantage.
- Unpublished `status: draft` files live on `main` and appear on raw GitHub.
- Drafting edits to an already-published page still requires a separate PR branch.

### Option 4: Published-by-default `main`, scoped draft branches (`learning/<topic>` + `user/<username>`), single-page `publish/<slug>` PRs, and Git-tracked structured `.meta/`

```mermaid
flowchart LR
  Main["main (published — default view)"]
  Human["Human edits published page"] --> UserBr["user/username"]
  Agent["Local / remote dw-learn"] --> SysPR["learning/topic PR"]
  Team["Any contributor: edit / discard"] --> SysPR
  SysPR -->|"merge whole topic"| Main
  SysPR -->|"publish/slug PR"| Main
  UserBr -->|"publish/slug PR + rebase"| Main
  Main -->|"ff-safe merge (clobbers slug)"| SysPR
```

#### Pros

- `main` equals published truth; native GitHub/GitLab reviews, `CODEOWNERS`, and CI apply directly.
- Supports whole-topic PR merges and single-page UI publishing without merge-base drift.
- Works on Git < 2.38 (`git 2.35.1`) via checkout-free `git show`, `git ls-tree`, `git diff-tree`, `git log --follow`, and temp-index plumbing.
- Extends `v0.27.0` directly (`user/<username>`, `ForgeAdapter.canPush()`, Hono services, `<slug>/{index.md,.meta/}`).
- Committed `.meta/records/*.md` gives PR reviewers inline evidence and immutable historical provenance.

#### Cons

- Must relax `WorktreeNotAllowedError` for internal managed worktrees.
- Needs optimistic concurrency (`baseSha`) in web editors and fetch + merge/rebase retry on `learning/<topic>`.
- Protected `main` turns single-page publish into an async PR awaiting checks/approval.
- Requires `DIFF-403` to separate Git-tracked `.meta/records/` from gitignored raw transcripts.

## Decision Outcome

Chosen option: **Option 4**, because it delivers published-by-default reading, topic-isolated rolling PRs, single-page UI publishing, and immutable versioned provenance without mutable-`drafts` merge-base bugs, works on Git < 2.38, and shares one clean contract across OSS (**Apache-2.0**) and Difflab.

### Positive Consequences

- `main` always equals published truth with native GitHub/GitLab reviews and zero merge-base drift.
- Single-page desktop/web publishing coexists cleanly with topic-isolated rolling PRs.
- Inline `.meta/` evidence strengthens PR review and enables immutable commit-level version history.
- Prevents confused-deputy branch creation on shared Git URLs while unifying OSS and Difflab under Apache-2.0.
- Compatible with Git >= 2.x (`git 2.35.1`) and reuses `v0.27.0`'s Hono services, `wikis.json` v2, and directory-per-article layout.

### Negative Consequences

- Depends on `DIFF-403` (Git-tracked structured `.meta/records/` vs gitignored raw transcripts) for historical `.meta/`.
- Needs SHA-scoped timestamp caching (replacing `git.ts` `timestampCache`) and relaxing `WorktreeNotAllowedError` for internal worktrees.
- Hosted Difflab history/draft views need a webhook-refreshed bare/blobless Git cache or batched GraphQL to avoid GitHub REST rate limits.
- Follow-up work: pre-publish broken-link warnings and `GitLabForge`.
- **Unknowns for `difflab-plan`:** (1) Rolling `learning/<topic>` support on embedded code-repo wikis (`subPath !== '.'`), (2) `diffwiki.yaml` topic-bucket schema, (3) `dw-recall` default scope (`main` vs `--include-prs`), and (4) root `NOTICE` file need.

## Design

### 1. View Modes, Edit Scoping, and Worktrees

```mermaid
flowchart LR
  Default["Default UI: main (Published)"] -->|"Lens: Personal"| UserRead["Read user/username via git show"]
  Default -->|"Lens: Learning PRs"| LearnRead["Read learning/topic via git show"]
  Default -->|"Edit published page"| UserWrite["Write user/username (primary checkout / API)"]
  LearnRead -->|"Edit or Discard article"| LearnWrite["Write learning/topic (managed worktree / API)"]
  Disk["Direct $EDITOR disk edit"] --> UserWrite
```

| Action | Target ref | Mechanism / API contract |
| --- | --- | --- |
| Read published wiki (default) | `main` | `GET /api/doc/:wiki/*` reads strictly published `main`; drafts stay hidden by default. |
| Inspect personal or learning draft | `DraftSelector` (`personal` default, `learning` + `topic`, `pr` + `prNumber`, or `branch`) | `GET /api/drafts/:wiki` and `GET /api/drafts/:wiki/*` use checkout-free `git show` and `git ls-tree`; zero disk checkout churn. |
| Edit published page or create local agent draft | `user/<username>` (`scope: 'personal'`, `--personal` / default) | Default Edit button (`PUT /api/drafts/:wiki/*`) and CLI `diffwiki draft create/update/edit <target> [--personal]` write locally to `user/<username>` without opening a learning PR (used by humans and local agent skills such as `dw-remember` or `dw-learn --personal`). |
| Sync personal drafts | `origin/user/<username>` | `diffwiki sync` and bare `diffwiki push` pull `origin/main`, rebase `user/<username>`, and push all personal draft commits to `origin/user/<username>` without opening a PR (opt-in `--pr` / `--merge` only); publishing individual pages uses `diffwiki draft publish` or the UI Publish button. |
| Edit learning draft | `learning/<topic>` (`scope: 'learning'` or `'pr'`) | Authorized contributor edits in-place via managed linked worktree (`~/.diffwiki/wikis/<slug>/worktrees/`) or `PUT /api/drafts/:wiki/*`; never copies to `user/<username>`. |
| Discard draft article | Selected draft (`personal`, `--learning`, `--pr`, or `--branch`) | `DELETE /api/drafts/:wiki/*` (or `diffwiki draft discard <target>`) reverts `<slug>/` to `origin/main` (or deletes new `<slug>/`); closes PR if empty. |
| Direct `$EDITOR` / IDE disk edit | `user/<username>` | Primary checkout stays on `user/<username>`; `diffwiki status` and UI warn on overlap with open `learning/<topic>` PRs. |

Readers see clean, audited `main` content unless they explicitly open a draft lens. Viewing drafts never switches branches on disk, while editing a system learning draft happens directly on `learning/<topic>` so teams refine or discard agent proposals in one shared place.

### 2. Rolling Learning PRs and Single-Page Publishing

```mermaid
sequenceDiagram
  participant User as Editor (Local / Web)
  participant UI as Diffwiki API / CLI
  participant Main as origin/main
  participant Topic as origin/learning/topic
  participant Other as origin/user/other

  User->>UI: Click Publish Page (slug)
  UI->>Main: Open & merge publish/slug PR (index.md + .meta/records/)
  UI->>Topic: Fast-forward-safe merge origin/main (resolve slug/ to main)
  Note over Topic: slug/ drops cleanly from topic PR diff
  UI->>UI: Rebase publisher's user/username onto origin/main
  Main-->>Other: Untouched — notify user/other of stale/conflicting draft
```

| Operation | Contract | Safety guarantee |
| --- | --- | --- |
| Whole-topic publish | `ForgeAdapter.squashMergeChangeRequest()` on `learning/<topic>` PR | Standard PR review, `CODEOWNERS`, and CI checks gate `main`. |
| Single-page publish | `POST /api/drafts/:wiki/*/publish` (or `diffwiki draft publish <target> [--learning <topic> \| --pr <n> \| --branch <ref>]`) extracts only `<slug>/` via temp `GIT_INDEX_FILE` + `publish/<slug>` PR | Selects exact source draft unambiguously (even if two open PRs modify `<slug>`); works on protected and unprotected `main`. |
| Learning PR reconciliation | Merge `origin/main` into **all** affected open `learning/*` PRs touching `<slug>/`, resolving `<slug>/` to `main` | Fast-forward safe; clobbers `<slug>/` across every overlapping learning PR so it disappears from their diffs without force-pushing. |
| Publisher personal branch sync | Rebase publisher's `user/<username>` onto `origin/main` | Clears `<slug>/` while keeping other personal drafts intact. |
| Other users' personal branches | Never mutated automatically | Users receive an *"out of date / conflict"* banner on their own branch. |

Teams can merge whole `learning/<topic>` PRs on GitHub/GitLab or publish individual pages directly from local, desktop, and web UIs. Clobbering `<slug>/` via a forward merge of `origin/main` into `learning/<topic>` keeps rolling agent PRs conflict-free while respecting every teammate's personal branch.

### 3. Human-vs-Agent Co-Editing on `learning/<topic>`

```mermaid
flowchart LR
  Human["Human edit (UI / worktree)"] -->|"baseSha check + user commit"| Branch["learning/topic"]
  Agent["Local dw-learn / Remote Difflab"] -->|"1. fetch origin/learning/topic"| Merge["2. merge/rebase cleanly"]
  Merge -->|"3. commit with Diffwiki-* trailers"| Push["4. ff push (retry on race)"]
  Push --> Branch
```

| Contract | Rule | Purpose |
| --- | --- | --- |
| Push policy | No bare force-push on `learning/<topic>` (`--force-with-lease` limited to `user/<username>`) | Prevents agents from overwriting human commits on shared topic PRs. |
| Agent commit trailers | `Diffwiki-Source: local\|remote` and `Diffwiki-Session: <id>` | Distinguishes agent commits from human-authored commits in Git history and future `dw-learn` runs. |
| Web optimistic concurrency | Write requests pass `baseSha` (`409 Conflict` if `<slug>/` moved on remote) | Prevents silent overwrites when a human and an agent edit concurrently. |
| Future `dw-learn` protection | Inspect human commits on open `learning/<topic>` before rewriting `<slug>/` | Preserves human prose as learning workflows evolve. |

Because humans and agents share `learning/<topic>` branches, agents always fetch and merge/rebase before pushing and tag their commits with trailers. Human edits remain intact and easy to identify during review and future automated learning passes.

### 4. Colocated `.meta/` Sync and Versioned Page History (`DIFF-403`)

```mermaid
flowchart LR
  Article["slug/index.md (Git-tracked)"] --> Commit["Git Commit SHA (immutable snapshot)"]
  Records["slug/.meta/records/*.md (Git-tracked)"] --> Commit
  Raw["Raw transcripts & harness logs (gitignored)"] -.->|"Future Difflab sync (outside Git)"| Difflab["Difflab Cloud"]
  Commit -->|"git log --follow index.md"| HistAPI["GET /api/doc/:wiki/:slug/history"]
  Commit -->|"git show + git ls-tree + git diff-tree"| RevAPI["GET /api/doc/:wiki/:slug/revisions/:sha"]
```

| Artifact / Endpoint | Storage & Git contract | Behavior |
| --- | --- | --- |
| `<slug>/index.md` | Git-tracked | Article prose rendered at `main`, draft refs, or past SHAs. |
| `<slug>/.meta/records/*.md` | Git-tracked (`pr-learning`, `codebase-learning`, `external-source-learning`, `session-learning`, `incident-learning`, `dream-learning`) | Travels in `learning/<topic>` PRs for review and persists in every commit on `main`. |
| Raw session transcripts & attachments | Gitignored / outside Git | Kept local in OSS; synced later outside Git via Difflab so private logs never enter team repos. |
| `GET /api/doc/:wiki/:slug/history` | `git log --follow --name-only -- <subpath>/<slug>/index.md` | Traces renames (single-file `--follow` recovers `<oldDir>/`), returning commit metadata and PR refs. |
| `GET /api/doc/:wiki/:slug/revisions/:sha` | `git show <sha>:<oldDir>/index.md`, `git ls-tree`, `git diff-tree` | Returns rendered prose, active `.meta/records/` at `<sha>`, and records added/modified/deprecated in `<sha>`; cached indefinitely by immutable SHA. |

Committing structured learning records right beside `index.md` solves two problems at once: PR reviewers can verify exact quotes and Before/After diffs inside GitHub/GitLab, and any past commit SHA becomes a self-contained snapshot of both the page and its provenance.

### 5. Git-URL Sharing, Authorization, Branch Protections, and OSS/Difflab Boundary (Apache-2.0)

```mermaid
flowchart TD
  URL["Shared Git URL"] --> Check["Read main:diffwiki.yaml + ForgeAdapter.canPush()"]
  Check -->|"Write access + allowed"| Contrib["Contributor Mode: edit user/* & learning/*"]
  Check -->|"No write + mode: fork-pr"| Fork["Fork-PR Mode: branch on personal fork -> PR"]
  Check -->|"No write (default)"| RO["Read-Only Mode: browse main, history, & open PRs"]
```

| Layer | Enforcement / Interface contract | Scope |
| --- | --- | --- |
| Local OSS CLI & UI | `ForgeAdapter.canPush()` + `main:diffwiki.yaml` (`contributions.mode`: `contributors-only` default, `fork-pr`, `read-only`; optional `contributors[]`) | Prevents accidental upstream pushes or fork spam on subscribed public URLs. |
| Git host (hard push gate) | VCS collaborator permissions + GitHub Rulesets (`Restrict creations` on `learning/**`) + `CODEOWNERS` | Blocks unauthorized raw `git push` at the server. |
| Difflab web human edits | GitHub App **user-to-server** OAuth tokens + Hono auth middleware on `createApiApp()` | GitHub enforces the intersection of app + user permissions (zero confused-deputy writes). |
| Difflab remote agent sessions | Server-side check against repo membership + protected `main:diffwiki.yaml` before installation-token write | Ensures remote sessions only push to authorized repos/topics. |
| Hosted auto-clone route | Auth + allowlist + rate-limit guards on `/[host=githost]/[owner]/[repo]/[...subpath]` | Prevents SSRF and unauthenticated clone abuse in multi-tenant hosting. |
| OSS licensing | Switch root + 5 packages (`diffwiki`, `diffwiki-core`, `diffwiki-app`, `diffwiki-graph`, `diffwiki-search`) from MIT to **Apache-2.0** | Matches `@cloudvoyant/helical-*` (Apache-2.0) while keeping Difflab hosted features cleanly separated via Hono DI services and `ForgeAdapter`. |

#### Branch Protection / Ruleset Requirements

| Branch pattern | Enable (Needed / Recommended) | Avoid / Watch out |
| --- | --- | --- |
| `main` | **Block force pushes**, **Restrict deletions** (protects immutable SHA version history), **Require PRs** (`0` approvals for solo/instant single-page publish, `>= 1` + `CODEOWNERS` for audited teams), optional **Require linear history** (pairs cleanly with squash-merging PRs), optional `diffwiki lint` status check. | Avoid `Restrict updates` without bypassing the Difflab App / maintainers if auto-merge is expected; `Require signed commits` rejects unsigned local OSS CLI commits unless users configure GPG/SSH signing. |
| `learning/**` | **Block force pushes** (protects human edits from agent clobbering), **Restrict creations** (bypass: authorized contributors / teams / Difflab App; free on public repos, Pro/Team/Enterprise on private repos). | **Avoid `Require linear history`** (blocks fast-forward-safe `origin/main` -> `learning/<topic>` clobber merges after single-page publish); avoid `Restrict updates` without bypassing contributors and the Difflab App; avoid `Require signed commits` for unsigned local `dw-learn` pushes. |
| `user/**` | Optional **Restrict creations** if orgs want naming hygiene (`user/<username>`). | **Avoid `Block force pushes`** and **avoid `Require linear history` conflicts** (`user/<username>` rebases onto `origin/main` via `--force-with-lease` on `diffwiki pull` and after single-page publish). |
| `publish/**` | Ephemeral single-page PR branches; delete automatically after merge (`delete_branch_on_merge`). | Avoid restricting creation for authorized contributors / Difflab App, or single-page UI publishing will fail with HTTP 403. |

Shared Git URLs default to read-only for anyone without push access, while GitHub App user-to-server tokens, `main:diffwiki.yaml` policy, and targeted Rulesets keep `main` immutable and `learning/**` safe from force-pushes without breaking rebases on `user/**` or forward reconciliation merges on `learning/**`. Shipping the core packages under Apache-2.0 keeps the OSS tool standalone and permissive for Difflab's hosted product layer.

## Decision History

- **2026-12-23:** Initial `proposed` ADR capturing Option 4 (originally allowing a learning draft to be copied into `user/<username>` when edited personally).
- **2026-12-24:** Removed copying system learning drafts into `user/<username>`. Authorized contributors edit, discard, or selectively publish articles directly on `learning/<topic>`. Added option diagrams, branch-protection ruleset requirements, `article` (published) vs `draft` (unpublished) CLI/API separation (`article update` removed in favor of `draft update`), `DraftSelector` (`--personal` default for human and local agent user-scoped drafts vs `--learning <topic>`, `--pr <number>`, `--branch <ref>`) for unambiguous multi-PR publishing, and personal-branch-only default `diffwiki sync`/`push` (pushing `user/<username>` to `origin/user/<username>` with no PR unless `--pr` is passed).

## References

- Local architecture docs: [docs/architecture/source-metadata.md](../../docs/architecture/source-metadata.md), [docs/architecture/wikis.md](../../docs/architecture/wikis.md)
- Local exploration (Revisions 1–6, project store): `.difflab/explore/git-wiki-architecture/SUMMARY.md`
- Git docs (`gitworkflows`, `rev-list-options` v2.47.0, `git-show`, `git-diff-tree` v2.47.0, `git-worktree`) — https://git-scm.com/docs/gitworkflows, https://raw.githubusercontent.com/git/git/v2.47.0/Documentation/rev-list-options.txt, https://git-scm.com/docs/git-show, https://raw.githubusercontent.com/git/git/v2.47.0/Documentation/git-diff-tree.txt, https://git-scm.com/docs/git-worktree (accessed 2026-12-19 / 2026-12-23)
- GitHub Docs (Rulesets, `CODEOWNERS`, GitHub Apps) — https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets, https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners, https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/about-creating-github-apps (accessed 2026-12-19)
- Prior art: Sveltia CMS (`https://sveltiacms.app/docs/workflows/editorial`, `open`), Decap CMS (`https://decapcms.org/docs/open-authoring/`), Keystatic (`https://keystatic.com/docs/github-mode`), TinaCMS (`https://tina.io/docs/drafts/editorial-workflow`), Pages CMS (`https://raw.githubusercontent.com/hunvreus/pagescms/main/docs/public/how-it-works.md`) (accessed 2026-12-19)
- Apache License, Version 2.0 — https://www.apache.org/licenses/LICENSE-2.0.txt (accessed 2026-12-19)

## Appendix

### Appendix A: Local and Web Editing Edge-Case Matrix

| Scenario | Git behavior | UI / CLI handling |
| --- | --- | --- |
| **Edit published page (no open learning PR)** | Writes to `user/<username>`. | Default Edit targets personal draft; publish runs `publish/<slug>` PR + rebases `user/<username>`. |
| **Edit or discard page in open `learning/<topic>` PR** | Updates or deletes/reverts `<slug>/` directly on `learning/<topic>` (via managed worktree or user-to-server token); never copies to `user/<username>`. | Badge signals open learning draft; direct Edit, Discard, and Publish actions act on `learning/<topic>`. |
| **Direct `$EDITOR` / IDE disk edits** | Primary checkout stays on `user/<username>`; `learning/<topic>` stays untouched. | `diffwiki status` and UI flag overlap with open `learning/<topic>` PRs and offer to apply edits there. |
| **Single-page publish clobbers open `learning/<topic>`** | `publish/<slug>` merges to `main`; fast-forward-safe merge of `origin/main` into `learning/<topic>` resolves `<slug>/` to `main`. | `<slug>/` drops from `learning/<topic>` PR diff; concurrent pushes trigger fetch-and-retry. |
| **Single-page publish conflicts with `user/<other>`** | `user/<other>` is never modified automatically. | UI/CLI notifies `<other>` that their personal draft is out of date / conflicted. |
| **Agent appends to `learning/<topic>` after human edit** | Fetch + merge/rebase cleanly with agent commit trailers (no bare force-push). | Human commits stay intact; web editor guards saves with `baseSha`. |
| **Read-only shared Git URL (`writable: false`)** | No upstream branch creation allowed. | Published view, history + `.meta/`, and open `learning/*` PR reading work; editing stays off unless `main:diffwiki.yaml` allows `fork-pr`. |
