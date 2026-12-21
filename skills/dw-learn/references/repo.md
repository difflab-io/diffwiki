# dw-learn repo — a local or external codebase

Learn durable knowledge from a code repository (this repo, another local path, or a remote git URL). No transcript is captured — you read the repo, extract notes, then mine them straight into drafts.

## 1. Resolve the source
- **No argument / `.`** → the current repo: `git rev-parse --show-toplevel`.
- **A local path** → use it directly, read-only.
- **A git URL** (`https://…`, `git@…`) → shallow-clone to a temp dir, read-only:
  ```bash
  dir=$(mktemp -d) && git clone --depth 1 "<url>" "$dir"
  ```
  Bound it: if the checkout exceeds ~500 MB (`du -sm "$dir"`), stop and report rather than mining a huge tree. Never clone into the diffwiki store. Remove the temp dir when done: `rm -rf "$dir"`.

## 2. Read the high-signal surface (do NOT read everything)
- `README*`, `docs/**`, `ARCHITECTURE*`, `CONTRIBUTING*`, and any ADRs (`docs/decisions/**`).
- Top-level structure (a shallow tree or `git ls-files | head`), package manifests (`package.json` / `pyproject.toml` / `Cargo.toml` / `go.mod`), and the main entry points.
- `git log --oneline -30` for recent themes.
- Respect `.gitignore`. Never read or echo secrets (`.env`, key files) — redact anything sensitive.

## 3. Capture source snippets
Follow `source-capture.md`. Save the verbatim relevant code/document excerpts with repository, file, line range, commit, and any local changes before mining (stored in colocated `.meta/` via `--template codebase-learning` with `--title` once articles are drafted). Retain enough context to interpret the snippet. A short inventory can guide routing, but cannot substitute for the source or establish a cause, preference, or general rule. Keep this packet until the drafted articles' colocated metadata captures it. It is not a session transcript.

## 4. Route
See `skills/dw-remember/references/routing.md` — route to a writable wiki and topic folder by subject; don't assume a fixed structure.
- The user's OWN repo → its diffwiki wiki (if writable).
- An EXTERNAL repo → a nested topic folder inside the user's writable `personal` wiki (e.g. `personal/<topic>/<repo-name>`). Tag external entries with the repo name and `external`.

## 5. Mine
Run `references/mine.md` over the extracted notes: architecture/how-to → guide; setup/run → recipe-with-steps; conventions/gotchas → guide or recipe. Dedupe via `dw-recall`, draft via `dw-remember`.

## Safety
- Read-only on external repos; clone shallow; bound the size; clean up temp clones.
- Redact secrets/tokens. Cap the number of drafts (default ~8) and report what was skipped.
