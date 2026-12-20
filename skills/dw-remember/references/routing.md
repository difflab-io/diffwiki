# dw-remember — routing (pick the best-fit writable wiki and topic folder)

Route by the NATURE of the knowledge **and the wikis that actually exist**. Every wiki is backed by one Git source; topics live as nested folders inside a wiki rather than separate wikis. Never target a read-only wiki (`writable: false`).

## 1. See what exists

```bash
diffwiki list --json              # slugs, source kind, path, and writable state
```

- Check `writable: true` before routing writes. Read-only remote wikis can be searched and read, never mutated.
- If the repo's `diffwiki.yaml` has `context.wikis`, prefer writable targets from that set.

## 2. Pick the best fit by subject — and organize topics as nested folders

Match the knowledge to the right **writable** wiki and organize subjects as nested folders (`<wiki>/<topic>/<subtopic>`):

- **About THIS repo/project** — its architecture, build, conventions, gotchas, decisions → the repo's own wiki (for example `<repo>/architecture`).
- **About a language / framework / ecosystem / general subject** — route to the user's writable personal/shared wiki (`personal` or `defaultWiki`) with a clean topic folder path:
  - Specific React frameworks or libraries → `personal/react/<framework>` (e.g. `personal/react/nextjs`, `personal/react/tanstack`).
  - General Python libraries → `personal/python/<library>` (e.g. `personal/python/pydantic`, `personal/python/fastapi`).
  - TypeScript libraries or tools → `personal/typescript/<tool>` (e.g. `personal/typescript/vitest`, `personal/typescript/zod`).
  - General engineering / agent workflows → `personal/<topic>/<subtopic>` (e.g. `personal/devtools/git`, `personal/ai/agents`).

Why nest inside one wiki: one Git repository holds all personal topic notes together, and `diffwiki search query -w personal --prefix typescript` scopes searches to any folder cleanly.

## 3. Show the proposed target wiki path

Routing has an element of taste. Whenever you propose or confirm an article (in `dw-remember` or `dw-learn`), **always show the target wiki path** (e.g. `personal/react/tanstack`, `personal/python/pydantic`, or `<repo>/architecture`) alongside the proposed title so the user can see and adjust where it will live.

If two wikis or folder paths could plausibly fit, show both and ask the user once.

## 4. No writable wiki yet?

If the user has no writable wiki yet:
- For project-specific knowledge inside a Git repo: guide them through `/dw-init` (`diffwiki init`).
- For personal/cross-project knowledge: initialize or add a local Git repo (`diffwiki add <path> -n personal`).

## Title — a human name, never the path

The article **title** is a short, human-readable phrase in Title Case — what a person would call the entry — **never a path or a slug**:

- ✅ `Add a Subcommand`, `Workspace Setup`, `Query Invalidation`
- ❌ `typescript/commander-cli/add-command`, `pnpm-workspace`, any slugified path

Pass nested targets as either `<wiki>/<subpath>:<Human Title>` or `<wiki>:<subpath>/<Human Title>`:

```bash
diffwiki article create "personal/react/tanstack:Query Invalidation" -b "..." -t "recipe,react,tanstack" --status draft
```

The CLI places the file at `<personal-repo>/react/tanstack/query-invalidation.md` and writes the clean leaf title (`Query Invalidation`) into frontmatter.
