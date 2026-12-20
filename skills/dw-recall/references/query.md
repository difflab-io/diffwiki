# dw-recall — filtering + output contract

## Wiki and prefix filters
- Source order: explicit caller override → repo `diffwiki.yaml` `context.wikis` → none (all wikis).
- The CLI accepts a comma-separated set: `-w my-repo,personal` and an optional folder prefix `--prefix typescript/vitest`.
- Slugs must match `diffwiki list`; an unknown slug errors — drop it and retry.

## Engine
- The engine is whatever `diffwiki` resolves (config `defaultSearch`, else built-in native BM25; supported engines: `native`, `ripgrep`, `qmd`). Pass `-t hybrid|semantic|keyword|fuzzy` only if the caller asks and the engine supports it.
- If the engine errors, `diffwiki` falls back to native and prints a `⚠` line; report the fallback but still return hits.

## Output contract (agent-callable)
Compact list form:
```
<title> (<wiki>) — <path>
  <snippet>
```
Body form (top N), each block:
```
### <title> — <wiki>/<slug>
<body with frontmatter stripped>
```
Keep total output tight; recall exists to fill context efficiently, not to dump the wiki.
