# Wikis, Discovery & Policy

In Diffwiki, one wiki maps directly to one Git repository or one subdirectory inside a monorepo. Topics are plain nested folders inside a wiki (for example `personal/typescript/testing`) rather than separate wikis.

## How Wikis Are Discovered

When you run `diffwiki add <target>` or open `/<host>/<owner>/<repo>` in the local web UI:

```mermaid
flowchart LR
  Input["Local path or Git URL"] --> CheckYaml{"Has diffwiki.yaml?"}
  CheckYaml -->|"yes"| UsePath["Use configured path (default '.')"]
  CheckYaml -->|"no"| CheckDocs{"Has docs/ folder?"}
  CheckDocs -->|"yes"| UseDocs["Use docs/"]
  CheckDocs -->|"no"| Reject["Reject: WikiSourceNotFoundError"]
  UsePath --> Perm["Check forge push access + origin/main policy"]
  UseDocs --> Perm
  Perm --> Save["Save entry in ~/.diffwiki/wikis.json"]
```

- Each registered wiki gets a stable identity (`<repoId>:<subPath>`), so two wikis in different subdirectories of one monorepo coexist cleanly.
- User-created linked Git worktrees cannot be registered directly (`WorktreeNotAllowedError`). Diffwiki manages its own isolated worktrees internally under `~/.diffwiki/wikis/<slug>/worktrees/`.

## Configuring `diffwiki.yaml`

Place `diffwiki.yaml` at the repository root (or inside a monorepo subdirectory):

```yaml
title: Engineering Wiki
path: wiki

contributions:
  mode: contributors-only # contributors-only | fork-pr | read-only
  contributors:
    - "@alice"
    - "@acme/platform-team"

learning:
  branchPrefix: learning/
  topics:
    recipes:
      - "recipes/**"
    architecture:
      - "architecture/**"

context:
  wikis:
    - eng
    - personal

site:
  repo: https://github.com/acme/eng-wiki
  copyright:
    text: © 2026 Acme
    url: https://github.com/acme
  home:
    cards:
      - icon: rocket
        title: Getting Started
        subtitle: Onboarding and team workflows.
        link: /eng/getting-started
```

### Contribution Policy Security

Diffwiki always reads `contributions` and `learning` from the protected remote default branch (`origin/<defaultBranch>:diffwiki.yaml`), never from an unmerged branch or dirty working tree. An unmerged PR cannot loosen its own write allowlist.

| `contributions.mode` | Behavior |
| --- | --- |
| `contributors-only` (default) | Requires remote push access and (when `contributors` is non-empty) a matching GitHub username or team |
| `fork-pr` | Allows authenticated non-pushers to propose edits through fork pull requests |
| `read-only` | Blocks all writes, edits, and pushes regardless of forge permissions |

If you lack push access or are unauthenticated on a remote repository, the wiki opens read-only (`writable: false`). Run `diffwiki refresh [slug]` to re-check permissions after access changes.

## Article Directory Layout

Every article is a directory containing `index.md` (or `index.mdx`) and optional colocated `.meta/` provenance files:

```text
<wiki-root>/
├── diffwiki.yaml
├── .gitignore                        # ignores **/.meta/local/ and **/.meta/attachments/
├── .meta/                            # wiki-wide provenance metadata
└── recipes/
    └── mise-setup/
        ├── index.md                  # article content
        └── .meta/                    # article provenance records & artifacts
```

Dot-prefixed path segments (such as `.meta`) are reserved and cannot be used as article slugs.

## Migrating Older Homes

Diffwiki checks `~/.diffwiki/config.json` on startup. When your home directory is behind the running CLI version, commands pause and ask you to run `diffwiki migrate`:

```bash
diffwiki migrate --dry-run   # preview planned changes without writing to disk
diffwiki migrate             # run all pending migrations in order
```

Built-in migrations chain automatically:

1. **`first-class-wikis` (`0.0.0 -> 0.24.0`):** Copies legacy v1 `collections/` and `registry.json` into `~/.diffwiki/wikis/personal/repo/<topic>/` and writes `wikis.json` (v2). Verifies file counts and SHA-256 checksums and keeps legacy directories untouched on disk.
2. **`article-dirs-and-colocated-meta` (`0.24.0 -> 0.27.0`):** Converts flat `<slug>.md` leaves into `<slug>/index.md`, rewrites relative links, copies legacy metadata into colocated `.meta/`, updates `.gitignore`, and skips read-only wikis with a warning.

## Removing a Wiki Safely

- `diffwiki remove <slug>` only unregisters the wiki from `~/.diffwiki/wikis.json`. Your files remain untouched.
- `diffwiki remove <slug> --delete-clone` deletes only a Diffwiki-managed clone (`~/.diffwiki/wikis/<slug>/repo`). It refuses dirty or unpushed clones unless `--force` is passed, and never deletes user checkouts or `personal`.

## Next Steps

- Learn how personal drafts and rolling PRs work in [Sync, Drafts & Publishing](sync-and-publishing.md).
- See how article provenance works in [Source Metadata & Provenance](source-metadata.md).
