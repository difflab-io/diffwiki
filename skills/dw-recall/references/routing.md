# dw-recall — routing (understand how wikis and topic folders are organized)

Every wiki in diffwiki is backed by one Git repository (or a subdirectory inside one). Topics live as nested folders inside a wiki (e.g. `personal/react/tanstack`, `personal/typescript/vitest`), and project-specific docs live in each repo's own wiki.

## 1. Inspect remembered wikis

```bash
diffwiki list --json
```

- If the current repo's `diffwiki.yaml` sets `context.wikis`, default recall to those wikis (`-w <a,b,c>`).
- Use `--prefix <folder>` when narrowing search to a specific topic folder inside a wiki (for example `-w personal --prefix typescript`).
