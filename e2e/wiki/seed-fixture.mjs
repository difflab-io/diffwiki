// e2e/wiki/seed-fixture.mjs
//
// Shared, idempotent seeder for the e2e fixture home and offline bare Git
// remotes. Both Playwright's globalSetup AND the static-export webServer call
// this so the exported bundle never depends on globalSetup having run first.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const E2E_REMOTES_DIR = '/tmp/diffwiki-e2e-remotes';
export const E2E_GITCONFIG = path.join(E2E_REMOTES_DIR, 'gitconfig');
export const E2E_SHIM_BIN = path.join(E2E_REMOTES_DIR, 'bin');

function runGit(args, cwd) {
  execFileSync('git', args, {
    cwd,
    stdio: 'pipe',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'diffwiki-e2e',
      GIT_AUTHOR_EMAIL: 'e2e@diffwiki.local',
      GIT_COMMITTER_NAME: 'diffwiki-e2e',
      GIT_COMMITTER_EMAIL: 'e2e@diffwiki.local',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
    },
  });
}

function initLocalRepo(dir) {
  if (!fs.existsSync(path.join(dir, '.git'))) {
    runGit(['init', '-b', 'main'], dir);
    runGit(['config', 'user.name', 'diffwiki-e2e'], dir);
    runGit(['config', 'user.email', 'e2e@diffwiki.local'], dir);
  }
  runGit(['add', '-A'], dir);
  const status = execFileSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' }).trim();
  if (status) {
    runGit(['commit', '-m', 'seed fixture'], dir);
  }
}

function createBareRemote(name, files) {
  const bareDir = path.join(E2E_REMOTES_DIR, `${name}.git`);
  const workDir = path.join(E2E_REMOTES_DIR, `_work-${name}`);
  fs.rmSync(bareDir, { recursive: true, force: true });
  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(workDir, { recursive: true });
  runGit(['init', '-b', 'main'], workDir);
  runGit(['config', 'user.name', 'diffwiki-e2e'], workDir);
  runGit(['config', 'user.email', 'e2e@diffwiki.local'], workDir);
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(workDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
  runGit(['add', '-A'], workDir);
  runGit(['commit', '-m', `seed ${name}`], workDir);
  runGit(['clone', '--bare', workDir, bareDir], E2E_REMOTES_DIR);
  fs.rmSync(workDir, { recursive: true, force: true });
  return bareDir;
}

/**
 * Seed offline bare Git remotes + gitconfig rewrite + `gh` CLI shim so Git URL
 * navigation tests run 100% offline with real git clones.
 */
export function seedOfflineRemotes() {
  fs.mkdirSync(E2E_REMOTES_DIR, { recursive: true });
  fs.mkdirSync(E2E_SHIM_BIN, { recursive: true });

  const validYamlBare = createBareRemote('valid-yaml', {
    'diffwiki.yaml': `title: Valid YAML Wiki\npath: wiki\n`,
    'wiki/index.md': `---
title: Valid YAML Wiki
tags:
  - remote
---

# Valid YAML Wiki

Loaded directly from a remote repository via \`diffwiki.yaml\`.
`,
    'wiki/guide/index.md': `---
title: Remote Guide
tags:
  - remote
  - guide
---

# Remote Guide

A page inside the remote wiki loaded from a Git URL.
`,
  });

  const docsOnlyBare = createBareRemote('docs-only', {
    'docs/index.md': `---
title: Docs Fallback Wiki
---

# Docs Fallback Wiki

Loaded automatically from the repository's \`docs/\` directory.
`,
    'docs/getting-started/index.md': `---
title: Getting Started
---

# Getting Started

Docs directory fallback works without \`diffwiki.yaml\`.
`,
  });

  const invalidEmptyBare = createBareRemote('invalid-empty', {
    'README.md': `# Plain Repo\n\nNo diffwiki.yaml and no docs directory.\n`,
  });

  const gitconfig = [
    `[url "file://${validYamlBare}"]`,
    `\tinsteadOf = https://github.com/e2e/valid-yaml.git`,
    `\tinsteadOf = https://github.com/e2e/valid-yaml`,
    `[url "file://${docsOnlyBare}"]`,
    `\tinsteadOf = https://github.com/e2e/docs-only.git`,
    `\tinsteadOf = https://github.com/e2e/docs-only`,
    `[url "file://${invalidEmptyBare}"]`,
    `\tinsteadOf = https://github.com/e2e/invalid-empty.git`,
    `\tinsteadOf = https://github.com/e2e/invalid-empty`,
    '',
  ].join('\n');
  fs.writeFileSync(E2E_GITCONFIG, gitconfig, 'utf8');

  const ghShim = path.join(E2E_SHIM_BIN, 'gh');
  fs.writeFileSync(
    ghShim,
    `#!/bin/sh
# Offline gh shim for Playwright E2E: report read-only for e2e/* remotes.
if [ "$1" = "api" ]; then
  echo "false"
  exit 0
fi
exit 0
`,
    { encoding: 'utf8', mode: 0o755 },
  );
}

/**
 * Seed the fixture DIFFWIKI_HOME with a v2 registry (`wikis.json`) and versioned `config.json`
 * and two wikis:
 * - `notes`: local writable wiki with nested guide/, svelte/, draft, private, archive/
 * - `devlog`: remote read-only wiki sharing the term "diffwiki"
 */
export function seedFixtureHome(home = process.env.DIFFWIKI_HOME) {
  if (!home) {
    throw new Error('seedFixtureHome: no home directory given and DIFFWIKI_HOME is unset');
  }

  seedOfflineRemotes();

  const notesDir = path.join(home, 'wikis', 'notes', 'repo');
  const introDir = path.join(notesDir, 'intro');
  const guideDir = path.join(notesDir, 'guide');
  const setupDir = path.join(guideDir, 'setup');
  const svelteRunesDir = path.join(notesDir, 'svelte', 'runes');
  const scratchpadDir = path.join(notesDir, 'scratchpad');
  const confidentialDir = path.join(notesDir, 'confidential');
  const archiveDir = path.join(notesDir, 'archive');
  const archiveOldNoteDir = path.join(archiveDir, 'old-note');
  const devlogDir = path.join(home, 'wikis', 'devlog', 'repo');
  const devlogReleaseDir = path.join(devlogDir, 'release');

  for (const dir of [
    path.join(notesDir, '.meta', 'records'),
    path.join(introDir, '.meta', 'records'),
    guideDir,
    setupDir,
    svelteRunesDir,
    scratchpadDir,
    confidentialDir,
    archiveDir,
    archiveOldNoteDir,
    devlogReleaseDir,
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  fs.writeFileSync(
    path.join(notesDir, '.meta', 'META.md'),
    `# Notes Meta\n\n- [20261221-wiki-note](./records/20261221-wiki-note.md)\n`,
    'utf8',
  );
  fs.writeFileSync(
    path.join(notesDir, '.meta', 'records', '20261221-wiki-note.md'),
    `---\ntitle: 20261221-wiki-note\nkind: session-summary\n---\n\n## Summary\n\nMETAONLYSENTINEL wiki metadata must stay hidden from UI readers.\n`,
    'utf8',
  );

  fs.writeFileSync(
    path.join(introDir, 'index.md'),
    `---
title: Introduction to diffwiki
tags:
  - overview
  - getting-started
---

# Introduction to diffwiki

Welcome to diffwiki — your local, git-friendly knowledge base.

Start by [setting up](/notes/guide/setup) your first wiki.

\`\`\`ts
import { listWikis } from 'diffwiki-core';

const wikis = await listWikis();
console.log(wikis.map((w) => w.slug));
\`\`\`

\`\`\`mermaid
flowchart LR
  A[diffwiki add] --> B[(~/.diffwiki)]
  B --> C[UI]
\`\`\`

## Feature Matrix

Inline code such as \`diffwiki serve\` should stay visually distinct from frontmatter tag pills.

| Capability | Mode | Priority | Notes |
| --- | :---: | ---: | --- |
| Local Search | BM25 | 1 | Uses \`diffwiki-search\` with zero network calls and wraps cleanly across multiple lines when descriptions grow longer than a single row. |
| Static Export | SSG | 2 | Generates precomputed graph layouts and static routes under \`dist-static/\`. |

## Wide Metrics Table

| Environment | Region | BuildTarget | BundleArtifactPath | RuntimeVersion | ColdStartLatencyMs | WarmLatencyMs | VerificationStatus |
| --- | --- | --- | --- | --- | --- | --- | --- |
| production-us-east-1-primary | us-east-1 | linux-x64-glibc | /srv/releases/diffwiki-app/dist-static/index.html | node-24.22.2-lts | 142 | 12 | verified-passing-snapshot |
| staging-eu-central-1-canary | eu-central-1 | linux-arm64-glibc | /srv/releases/diffwiki-app/dist-node/server.mjs | node-24.22.2-lts | 158 | 14 | verified-passing-snapshot |

## Architecture Notes

Diffwiki stores markdown files directly inside versioned Git repositories so teams can edit, diff, and review documentation alongside source code.

Each article renders through the unified Markdown pipeline, producing Shiki-highlighted code blocks, Mermaid diagrams, and structured headings for the table of contents.

## Operations Checklist

Verify that local development runs against an isolated store before testing destructive migrations or bulk edits.

Run end-to-end Playwright checks against the local dev server, the production Node bundle, and the static export before publishing changes.

## Reference Links

Keep navigation predictable across desktop and narrow viewports by relying on shared Helical layout primitives and semantic theme tokens.
`,
    'utf8',
  );

  fs.writeFileSync(
    path.join(introDir, '.meta', 'META.md'),
    `# Intro Meta\n\n- [20261221-note](./records/20261221-note.md)\n`,
    'utf8',
  );
  fs.writeFileSync(
    path.join(introDir, '.meta', 'records', '20261221-note.md'),
    `---\ntitle: 20261221-note\nkind: session-learning\n---\n\n## Summary\n\nMETAONLYSENTINEL colocated article metadata must stay hidden from UI readers.\n`,
    'utf8',
  );

  fs.writeFileSync(
    path.join(guideDir, 'index.md'),
    `---
title: Guide
---

# Guide

Start with the [setup steps](./setup).
`,
    'utf8',
  );

  fs.writeFileSync(
    path.join(setupDir, 'index.mdx'),
    `---
title: Setting Up
tags:
  - setup
  - getting-started
---

# Setting Up

Run \`mise run dev\` to start the UI.

This nested page renders from plain **markdown**.
`,
    'utf8',
  );

  // Nested topic folder inside `notes` for folder-prefix search filtering.
  fs.writeFileSync(
    path.join(svelteRunesDir, 'index.md'),
    `---
title: Svelte Runes in diffwiki
tags:
  - svelte
---

# Svelte Runes in diffwiki

Notes on Svelte 5 runes inside the diffwiki web app.
`,
    'utf8',
  );

  fs.writeFileSync(
    path.join(scratchpadDir, 'index.md'),
    `---
title: Scratchpad WIP
status: draft
---

# Scratchpad WIP

A work-in-progress scratch page.
`,
    'utf8',
  );

  fs.writeFileSync(
    path.join(confidentialDir, 'index.md'),
    `---
title: Confidential Memo
audience: private
---

# Confidential Memo

An internal-only memo.
`,
    'utf8',
  );

  fs.writeFileSync(
    path.join(archiveDir, 'index.md'),
    `---
title: Archive
audience: private
---

# Archive

Retired notes, hidden from the published site.
`,
    'utf8',
  );

  fs.writeFileSync(
    path.join(archiveOldNoteDir, 'index.md'),
    `---
title: Old Note
---

# Old Note

A public leaf that must still be skipped because its folder is private.
`,
    'utf8',
  );

  fs.writeFileSync(
    path.join(devlogReleaseDir, 'index.md'),
    `---
title: diffwiki release notes
tags:
  - changelog
  - overview
---

# diffwiki release notes

The diffwiki devlog tracks each release of the knowledge base.
`,
    'utf8',
  );

  initLocalRepo(notesDir);
  initLocalRepo(devlogDir);

  const now = new Date().toISOString();
  const registry = {
    version: 2,
    wikis: [
      {
        id: `local:${notesDir}:.`,
        slug: 'notes',
        title: 'notes',
        source: { kind: 'local' },
        path: notesDir,
        repoRoot: notesDir,
        subPath: '.',
        managed: true,
        writable: true,
        createdAt: now,
      },
      {
        id: 'github.com/e2e/devlog:.',
        slug: 'devlog',
        title: 'devlog',
        source: {
          kind: 'remote',
          remoteUrl: 'https://github.com/e2e/devlog.git',
          forge: 'github',
          defaultBranch: 'main',
        },
        path: devlogDir,
        repoRoot: devlogDir,
        subPath: '.',
        managed: true,
        writable: false,
        writableCheckedAt: now,
        createdAt: now,
      },
    ],
  };

  fs.writeFileSync(path.join(home, 'wikis.json'), JSON.stringify(registry, null, 2), 'utf8');
  fs.writeFileSync(
    path.join(home, 'config.json'),
    JSON.stringify({ defaultWiki: 'notes', version: '0.27.0' }, null, 2),
    'utf8',
  );

  return home;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const home = process.env.DIFFWIKI_HOME;
  if (!home) {
    console.error('seed-fixture: DIFFWIKI_HOME must be set');
    process.exit(1);
  }
  seedFixtureHome(home);
}
