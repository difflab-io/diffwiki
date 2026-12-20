# dw-init — exact commands

## In-repo wiki
```bash
# slug defaults to the repo name; path defaults to wiki/
diffwiki init -n <slug> -p <path>
```
This creates `<repo>/<path>/`, writes a single-path `<repo>/diffwiki.yaml`, and registers the wiki in `~/.diffwiki/wikis.json`:
```yaml
title: <title>
path: <path>
```

## Add an existing local or remote Git repo
```bash
diffwiki add <local-path-or-git-url> [-p <subdir>] [-n <slug>]
```
Remote repositories with `diffwiki.yaml` or `docs/` are cloned under `~/.diffwiki/wikis/<slug>/repo` and probed for push permission (read-only if you lack push access).

## Recall context (via the CLI — never hand-edit diffwiki.yaml)
Set the recall context with the `context` command; it edits `diffwiki.yaml` in place, preserving your other keys and comments (and creating the file if needed):
```bash
diffwiki context set <this-wiki>,personal
diffwiki context show      # verify
```
Use only wiki slugs that appear in `diffwiki list` (the command warns on unknown slugs). `context add <slugs>` / `context remove <slugs>` adjust the list incrementally.

## Indexing (optional, when qmd is installed)
```bash
diffwiki doctor                     # check search engine readiness
diffwiki search index --engine qmd  # rebuild the qmd index
```
