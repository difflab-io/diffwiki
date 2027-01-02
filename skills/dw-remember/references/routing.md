# dw-remember — routing (pick the best-fit writable wiki and topic folder)

Follow `references/taxonomy-routing.md` for full discovery, taxonomy inspection, conceptual-domain matching, and cross-cutting split/cross-link rules. Never target a read-only wiki (`writable: false`).

## Quick routing checklist

1. **Discover writable wikis & context:** Run `diffwiki list --json` and `diffwiki context show`. Keep only wikis with `writable: true`.
2. **Inspect real wiki taxonomy:** Check the actual folder tree under each candidate wiki's `path` (`find "<wiki-path>" -maxdepth 3 -type d -not -path '*/.*' | sort`), read relevant `index.md` topic indexes, list existing articles (`diffwiki search query "" -w <wiki> --engine native --json`), and check open drafts (`diffwiki draft list <wiki> --json`).
3. **Match conceptual domain, not surface keywords:** Match existing folders inside the active wiki (for example `<repo>/architecture` for this project, a writable team wiki for shared team rules, or the exact matching domain folder inside `personal/`). Mark brand-new folders `(new folder)` explicitly.
4. **Flag cross-cutting overlap:** If the knowledge spans multiple domains (e.g., a CLI tool recipe plus a testing/verification rule or agent workflow rule), propose either splitting into focused linked articles or placing in the primary conceptual domain with explicit `## See Also` cross-links and alternate folder options.
5. **Confirm and write as a v2 draft:** Always show `<wiki>[/<subpath>]:<Human Title>` (Title Case, never a path or slug) and confirm when placement is ambiguous. Create/update via `diffwiki draft create|update "<wiki>/<subpath>:<Human Title>" --personal` (or `--learning <topic>`), which writes `<wiki-path>/<subpath>/<slug>/index.md` + colocated `.meta/`.

## No writable wiki yet?

- For project-specific knowledge inside a Git repo: guide the user through `/dw-init` (`diffwiki init`).
- For personal/cross-project knowledge: initialize or add a local Git repo (`diffwiki add <path> -n personal`).
