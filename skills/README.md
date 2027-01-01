# diffwiki agent skills

Agent-agnostic skills for diffwiki. Each skill is a standard `SKILL.md` package ([agentskills.io](https://agentskills.io)) that installs as one self-contained folder via the `skills` CLI and runs on any compatible agent (Claude Code, Antigravity, Cursor, Codex, Gemini CLI, OpenCode, Goose, pi).

## Skills

- `dw-install`: install the diffwiki CLI.
- `dw-init`: initialize an in-repo wiki or add a Git repository wiki and configure recall context.
- `dw-remember`: create or update one templated draft routed to a writable wiki and topic folder (for example `personal/react/tanstack`).
- `dw-forget`: remove articles from `defaultWiki` or a named wiki, or unregister wikis via `diffwiki remove`.
- `dw-recall`: fetch relevant entries as compact snippets while honoring `context.wikis` and excluding `system` content.
- `dw-sync`: pull upstream changes and push non-draft updates across remembered remote wikis (or one wiki with `-w`), skipping read-only wikis on push and never merging unless requested.
- `dw-lint`: run `diffwiki lint` and offer fixes via `dw-reviewer`.
- `dw-learn`: capture raw harness sessions and `.difflab` plan/review feedback into `transcripts` metadata, propose learning candidates, and draft approved entries across `session`, `history`, and `repo` modes.
- `dw-dream`: run a periodic improve, dedupe, and prune pass using `transcripts` and source metadata.
- `dw-help`: explain the diffwiki CLI and installed `dw-*` skills.

## Shared assets (`shared/` + build)

Each skill stays inside its own folder with no cross-skill imports. Shared agents and reference guides live in `skills/shared/` and copy into every skill at build time:

- `shared/agents/`: `dw-author`, `dw-reviewer`, `dw-researcher`.
- `shared/references/technical-writing-guide.md`: five writing rules (use `/simple-english`, keep artifacts terse, avoid walls of text, avoid inline file/class lists, prefer Mermaid or draw.io diagrams) plus a mandatory second pass to shorten further.
- `shared/references/source-capture.md`: raw source and metadata capture workflow.
- `shared/references/templates/`: bundled article and `category: meta` templates vendored automatically from `apps/diffwiki/templates/*.md` by `mise run skills:build`.

```bash
mise run skills:build      # copy shared/* into every skill (commit the result)
mise run skills:validate   # check vendor drift, frontmatter, and self-containment
```

Edit `shared/`, run `mise run skills:build`, and commit the result. Skill-specific references (such as `routing.md` in `dw-remember` and `dw-recall`) stay in that skill's own `references/` folder.

## Templates

Authoring and metadata templates ship with the `diffwiki` CLI and copy into `~/.diffwiki/templates` via `diffwiki templates init`. Run `diffwiki templates list` to inspect available shapes.

## Install

```bash
npx agentskills install diffwiki/dw-install
```

If you install skills before diffwiki, run `/dw-install` to install the CLI, then run `/dw-init` to seed templates and configure a wiki.
