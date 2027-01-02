import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InvalidTargetError } from './errors';
import { defaultCommandRunner } from './forge';
import {
  invalidateHistoryCache,
  listPageHistory,
  readPageAtRef,
  readPageMetaArtifact,
  readPageMetaRecords,
  readPageRevision,
} from './history';
import { registerWiki } from './store';
import type { WikiEntry } from './types';

// fixtures --------------------------------------------------------------------

let homeDir: string;
let repoDir: string;
let wikiEntry: WikiEntry;
const prevHome = process.env.DIFFWIKI_HOME;

beforeEach(async () => {
  invalidateHistoryCache();
  homeDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-hist-home-')));
  repoDir = path.join(homeDir, 'wikis', 'eng', 'repo');
  process.env.DIFFWIKI_HOME = homeDir;
  await fs.mkdir(repoDir, { recursive: true });
  await git(repoDir, ['init', '-b', 'main']);
  await git(repoDir, ['config', 'user.name', 'Alice']);
  await git(repoDir, ['config', 'user.email', 'alice@example.test']);

  wikiEntry = {
    id: `path:${repoDir}#.`,
    slug: 'eng',
    title: 'Engineering',
    source: { kind: 'local', defaultBranch: 'main' },
    path: repoDir,
    repoRoot: repoDir,
    subPath: '.',
    managed: true,
    writable: true,
    createdAt: new Date().toISOString(),
  };
  await registerWiki(wikiEntry);
});

afterEach(async () => {
  if (prevHome === undefined) delete process.env.DIFFWIKI_HOME;
  else process.env.DIFFWIKI_HOME = prevHome;
  await fs.rm(homeDir, { recursive: true, force: true });
});

// integration -----------------------------------------------------------------

describe('given a published article renamed across commits with tracked provenance records', () => {
  let sha1: string;
  let sha2: string;
  let sha3: string;

  beforeEach(async () => {
    // Commit 1: original path guides/old-setup with initial learning record
    await fs.mkdir(path.join(repoDir, 'guides', 'old-setup', '.meta', 'records'), { recursive: true });
    await fs.writeFile(
      path.join(repoDir, 'guides', 'old-setup', 'index.md'),
      '---\ntitle: Old Setup\ntags: [setup]\n---\n\n# Old Setup\n\nVersion one prose.\n',
      'utf8',
    );
    await fs.writeFile(
      path.join(repoDir, 'guides', 'old-setup', '.meta', 'records', '20261220-initial.md'),
      '---\ntitle: Initial Evidence\nkind: session-learning\nwiki: eng\ncaptured_at: "2026-12-20T00:00:00.000Z"\n---\n\nFirst evidence quote.\n',
      'utf8',
    );
    await git(repoDir, ['add', '-A']);
    await git(repoDir, ['commit', '-m', 'docs(setup): initial setup guide (#11)']);
    sha1 = await git(repoDir, ['rev-parse', 'HEAD']);

    // Commit 2: rename guides/old-setup -> recipes/setup (index.md + .meta/records/)
    await fs.mkdir(path.join(repoDir, 'recipes'), { recursive: true });
    await git(repoDir, ['mv', 'guides/old-setup', 'recipes/setup']);
    await git(repoDir, ['commit', '-m', 'docs(setup): move setup under recipes (#12)']);
    sha2 = await git(repoDir, ['rev-parse', 'HEAD']);

    // Commit 3: edit prose and add a second provenance record
    await fs.writeFile(
      path.join(repoDir, 'recipes', 'setup', 'index.md'),
      '---\ntitle: Setup Recipe\ntags: [setup, recipe]\n---\n\n# Setup Recipe\n\nVersion three prose with updates.\n',
      'utf8',
    );
    await fs.writeFile(
      path.join(repoDir, 'recipes', 'setup', '.meta', 'records', '20261224-update.md'),
      '---\ntitle: Updated Evidence\nkind: pr-learning\nwiki: eng\ncaptured_at: "2026-12-24T00:00:00.000Z"\n---\n\nSecond PR review quote.\n',
      'utf8',
    );
    await git(repoDir, ['add', '-A']);
    await git(repoDir, ['commit', '-m', 'docs(setup): update setup recipe (#15)']);
    sha3 = await git(repoDir, ['rev-parse', 'HEAD']);
  });

  it('when a reader opens its version history, then commits with content or provenance changes appear across renames while pure R100 renames are omitted', async () => {
    // Act
    const revisions = await listPageHistory('eng', 'recipes/setup');

    // Assert
    expect(revisions.map((r) => r.sha)).toEqual([sha3, sha1]);
    expect(revisions.map((r) => r.sha)).not.toContain(sha2);
    expect(revisions[0].prNumber).toBe(15);
    expect(revisions[0].historicalDir).toBe('recipes/setup');
    expect(revisions[0].metaChanged).toEqual([{ path: 'recipes/setup/.meta/records/20261224-update.md', status: 'A' }]);
    expect(revisions[1].prNumber).toBe(11);
    expect(revisions[1].historicalDir).toBe('guides/old-setup');
    expect(revisions[1].metaChanged).toEqual([
      { path: 'guides/old-setup/.meta/records/20261220-initial.md', status: 'A' },
    ]);
  });

  it('when viewing an older pre-rename version, then the historical content and its matching provenance records are returned', async () => {
    // Act
    const snap1 = await readPageRevision('eng', 'recipes/setup', sha1);
    const snap3 = await readPageRevision('eng', 'recipes/setup', sha3);

    // Assert
    expect(snap1).not.toBeNull();
    expect(snap1!.doc.title).toBe('Old Setup');
    expect(snap1!.doc.html).toContain('Version one prose.');
    expect(snap1!.metaRecords).toHaveLength(1);
    expect(snap1!.metaRecords[0].title).toBe('Initial Evidence');
    expect(snap1!.metaRecords[0].changeInCommit).toBe('A');
    expect(snap1!.metaRecords[0].html).toContain('First evidence quote.');

    expect(snap3).not.toBeNull();
    expect(snap3!.doc.title).toBe('Setup Recipe');
    expect(snap3!.metaRecords).toHaveLength(2);
    expect(snap3!.metaRecords.find((r) => r.id === '20261224-update')?.changeInCommit).toBe('A');
  });

  it('when previewing a draft branch while local edits exist on disk, then both published and draft versions render without touching uncommitted work', async () => {
    // Arrange
    await git(repoDir, ['checkout', '-b', 'learning/recipes']);
    await fs.writeFile(
      path.join(repoDir, 'recipes', 'setup', 'index.md'),
      '---\ntitle: Draft Recipe\ntags: [recipe]\n---\n\n# Draft Recipe\n\nUnpublished learning draft.\n',
      'utf8',
    );
    await git(repoDir, ['add', '-A']);
    await git(repoDir, ['commit', '-m', 'docs(recipes): draft update']);
    await git(repoDir, ['checkout', 'main']);
    await fs.writeFile(path.join(repoDir, 'recipes', 'setup', 'index.md'), 'DIRTY UNCOMMITTED WORK\n', 'utf8');

    // Act
    const mainPage = await readPageAtRef('eng', 'recipes/setup', 'main');
    const draftPage = await readPageAtRef('eng', 'recipes/setup', 'learning/recipes');
    const diskContent = await fs.readFile(path.join(repoDir, 'recipes', 'setup', 'index.md'), 'utf8');

    // Assert
    expect(mainPage?.kind).toBe('doc');
    if (mainPage?.kind === 'doc') expect(mainPage.html).toContain('Version three prose');
    expect(draftPage?.kind).toBe('doc');
    if (draftPage?.kind === 'doc') expect(draftPage.html).toContain('Unpublished learning draft.');
    expect(diskContent).toBe('DIRTY UNCOMMITTED WORK\n');
  });

  it('when requesting an invalid revision identifier, then the request is rejected', async () => {
    // Act & Assert
    await expect(readPageRevision('eng', 'recipes/setup', 'not-a-sha!')).rejects.toThrow(InvalidTargetError);
  });
});

describe('given an article migrated from a flat markdown file with legacy or uncommitted provenance', () => {
  it('when viewing history before the migration commit, then the pre-migration flat article still renders', async () => {
    // Arrange
    await fs.mkdir(path.join(repoDir, 'legacy'), { recursive: true });
    await fs.writeFile(
      path.join(repoDir, 'legacy', 'guide.md'),
      '---\ntitle: Legacy Flat Guide\ntags: [legacy]\n---\n\n# Legacy Flat Guide\n\nPre-migration flat prose.\n',
      'utf8',
    );
    await git(repoDir, ['add', '-A']);
    await git(repoDir, ['commit', '-m', 'docs: seed flat guide']);
    const flatSha = await git(repoDir, ['rev-parse', 'HEAD']);

    await git(repoDir, ['checkout', '-b', 'user/alice']);
    await fs.mkdir(path.join(repoDir, 'guides', 'setup'), { recursive: true });
    await git(repoDir, ['mv', 'legacy/guide.md', 'guides/setup/index.md']);
    await git(repoDir, ['commit', '-m', 'chore(migrate): convert to directory layout']);
    const dirSha = await git(repoDir, ['rev-parse', 'HEAD']);

    // Act
    const revisions = await listPageHistory('eng', 'guides/setup');
    const oldestSnap = await readPageRevision('eng', 'guides/setup', flatSha);

    // Assert: pure R100 migration move is omitted from history, leaving the authoring commit
    expect(revisions.map((r) => r.sha)).toEqual([flatSha]);
    expect(revisions.map((r) => r.sha)).not.toContain(dirSha);
    expect(revisions[0].historicalFile).toBe('legacy/guide.md');
    expect(oldestSnap).not.toBeNull();
    expect(oldestSnap!.doc.title).toBe('Legacy Flat Guide');
    expect(oldestSnap!.doc.html).toContain('Pre-migration flat prose.');
  });

  it('when legacy gitignored provenance records exist on disk, then they appear on the latest version without leaking into older commits', async () => {
    // Arrange
    await fs.writeFile(path.join(repoDir, '.gitignore'), '.meta/\n', 'utf8');
    await fs.mkdir(path.join(repoDir, 'guides', 'legacy-meta'), { recursive: true });
    await fs.writeFile(
      path.join(repoDir, 'guides', 'legacy-meta', 'index.md'),
      '---\ntitle: Legacy Meta Page\n---\n\n# Legacy Meta Page\n\nCommit one.\n',
      'utf8',
    );
    await git(repoDir, ['add', '-A']);
    await git(repoDir, ['commit', '-m', 'docs: seed legacy meta page']);
    const sha1 = await git(repoDir, ['rev-parse', 'HEAD']);

    await fs.writeFile(
      path.join(repoDir, 'guides', 'legacy-meta', 'index.md'),
      '---\ntitle: Legacy Meta Page\n---\n\n# Legacy Meta Page\n\nCommit two.\n',
      'utf8',
    );
    await fs.mkdir(path.join(repoDir, 'guides', 'legacy-meta', '.meta', 'records'), { recursive: true });
    await fs.writeFile(
      path.join(repoDir, 'guides', 'legacy-meta', '.meta', 'records', '20261113-legacy.md'),
      '---\nkind: history\nwiki: eng\ncaptured_at: "2026-11-13T07:40:11.197Z"\n---\n\n## Stated rationale\n\nLegacy captured evidence.\n',
      'utf8',
    );
    await git(repoDir, ['add', '-A']);
    await git(repoDir, ['commit', '-m', 'docs: update legacy meta page']);
    const sha2 = await git(repoDir, ['rev-parse', 'HEAD']);

    // Act
    const headSnap = await readPageRevision('eng', 'guides/legacy-meta', sha2);
    const oldSnap = await readPageRevision('eng', 'guides/legacy-meta', sha1);

    // Assert
    expect(headSnap?.fromLegacyDisk).toBe(true);
    expect(headSnap?.metaRecords).toHaveLength(1);
    expect(headSnap?.metaRecords[0].kind).toBe('history');
    expect(headSnap?.metaRecords[0].title).toBe('History');
    expect(headSnap?.metaRecords[0].toc).toEqual([
      { slug: 'meta-20261113-legacy-stated-rationale', text: 'Stated rationale', depth: 2 },
    ]);
    expect(headSnap?.metaRecords[0].html).toContain('id="meta-20261113-legacy-stated-rationale"');
    expect(headSnap?.metaRecords[0].html).toContain('Legacy captured evidence.');
    expect(oldSnap?.metaRecords).toHaveLength(0);
  });

  it('when viewing provenance for an uncommitted draft or a learning PR branch, then its records render with readable fallback titles', async () => {
    // Arrange — uncommitted local draft with a record lacking an explicit title
    await fs.mkdir(path.join(repoDir, 'drafts', 'new-tip', '.meta', 'records'), { recursive: true });
    await fs.writeFile(
      path.join(repoDir, 'drafts', 'new-tip', 'index.md'),
      '---\ntitle: New Tip\n---\n\n# New Tip\n\nUncommitted prose.\n',
      'utf8',
    );
    await fs.writeFile(
      path.join(repoDir, 'drafts', 'new-tip', '.meta', 'records', '20261231-note.md'),
      '---\nkind: pr-learning\nwiki: eng\n---\n\n## Rationale\n\nCaptured before first commit.\n',
      'utf8',
    );

    // Arrange — learning branch with a committed record while main stays clean
    await fs.mkdir(path.join(repoDir, 'guides', 'branch-only'), { recursive: true });
    await fs.writeFile(path.join(repoDir, 'guides', 'branch-only', 'index.md'), '# Base\n', 'utf8');
    await git(repoDir, ['add', 'guides/branch-only/index.md']);
    await git(repoDir, ['commit', '-m', 'docs: seed base']);
    await git(repoDir, ['checkout', '-b', 'learning/tips']);
    await fs.mkdir(path.join(repoDir, 'guides', 'branch-only', '.meta', 'records'), { recursive: true });
    await fs.writeFile(
      path.join(repoDir, 'guides', 'branch-only', '.meta', 'records', '20261231-learning.md'),
      '---\nkind: session-learning\nwiki: eng\n---\n\nLearning PR evidence.\n',
      'utf8',
    );
    await git(repoDir, ['add', 'guides/branch-only/.meta/records/20261231-learning.md']);
    await git(repoDir, ['commit', '-m', 'docs(tips): add learning record']);
    await git(repoDir, ['checkout', 'main']);

    // Act
    const uncommittedMeta = await readPageMetaRecords('eng', 'drafts/new-tip');
    const branchMeta = await readPageMetaRecords('eng', 'guides/branch-only', { ref: 'refs/heads/learning/tips' });

    // Assert
    expect(uncommittedMeta.fromDisk).toBe(true);
    expect(uncommittedMeta.records).toHaveLength(1);
    expect(uncommittedMeta.records[0].title).toBe('PR learning');
    expect(uncommittedMeta.records[0].html).toContain('Captured before first commit.');

    expect(branchMeta.records).toHaveLength(1);
    expect(branchMeta.records[0].title).toBe('Session learning');
    expect(branchMeta.records[0].html).toContain('Learning PR evidence.');
  });

  it('when viewing multiple provenance records with mixed links, then active records sort newest-first and unroutable metadata links are neutralized', async () => {
    // Arrange
    const metaDir = path.join(repoDir, 'guides', 'meta-links', '.meta', 'records');
    await fs.mkdir(metaDir, { recursive: true });
    await fs.writeFile(
      path.join(repoDir, 'guides', 'meta-links', 'index.md'),
      '---\ntitle: Meta Links\n---\n\n# Meta Links\n',
      'utf8',
    );
    await fs.writeFile(
      path.join(metaDir, '20261101-old-active.md'),
      [
        '---',
        'title: Older Active Record',
        'kind: session-learning',
        'wiki: eng',
        'captured_at: "2026-11-01T10:00:00Z"',
        '---',
        '',
        '## References',
        '',
        '- [External Docs](https://example.com/docs)',
        '- [Newer Sibling](./20261201-newer-active.md)',
        '- [Broken Pointer](./20261001-missing.md)',
        '- [Raw Attachment](../attachments/20261101/log.txt)',
        '- [Other Wiki](../../../../transcripts/foo/.meta/records/bar.md)',
        '- [Related Article](../../../setup/index.md)',
      ].join('\n'),
      'utf8',
    );
    await fs.writeFile(
      path.join(metaDir, '20261201-newer-active.md'),
      [
        '---',
        'title: Newer Active Record',
        'kind: pr-learning',
        'wiki: eng',
        'captured_at: "2026-12-01T10:00:00Z"',
        '---',
        '',
        '## Summary',
        '',
        'Newer evidence.',
      ].join('\n'),
      'utf8',
    );
    await fs.writeFile(
      path.join(metaDir, '20261215-deprecated.md'),
      [
        '---',
        'title: Deprecated Record',
        'kind: session-learning',
        'wiki: eng',
        'status: deprecated',
        'captured_at: "2026-12-15T10:00:00Z"',
        '---',
        '',
        '## Summary',
        '',
        'Superseded evidence.',
      ].join('\n'),
      'utf8',
    );
    await git(repoDir, ['add', 'guides/meta-links']);
    await git(repoDir, ['commit', '-m', 'docs: add mixed provenance records']);

    // Act
    const result = await readPageMetaRecords('eng', 'guides/meta-links', { ref: 'HEAD' });

    // Assert
    expect(result.records.map((r) => r.id)).toEqual([
      '20261201-newer-active',
      '20261101-old-active',
      '20261215-deprecated',
    ]);
    const oldHtml = result.records[1].html;
    expect(oldHtml).toContain('href="https://example.com/docs"');
    expect(oldHtml).toContain('href="#meta-20261201-newer-active"');
    expect(oldHtml).toContain('href="/eng/guides/setup"');
    expect(oldHtml).toContain('<code class="meta-unlinked-ref">Broken Pointer</code>');
    expect(oldHtml).toContain('<code class="meta-unlinked-ref">Raw Attachment</code>');
    expect(oldHtml).toContain('<code class="meta-unlinked-ref">Other Wiki</code>');
    expect(oldHtml).not.toContain('href="/eng/guides/meta-links/20261001-missing"');
  });

  it('when a provenance record embeds images or reports under artifacts, then links resolve to versioned URLs and committed bytes stream safely', async () => {
    // Arrange
    const metaRecDir = path.join(repoDir, 'guides', 'with-artifacts', '.meta', 'records');
    const metaArtDir = path.join(repoDir, 'guides', 'with-artifacts', '.meta', 'artifacts');
    await fs.mkdir(metaRecDir, { recursive: true });
    await fs.mkdir(metaArtDir, { recursive: true });
    await fs.writeFile(
      path.join(repoDir, 'guides', 'with-artifacts', 'index.md'),
      '---\ntitle: Artifact Provenance\n---\n\n# Artifact Provenance\n',
      'utf8',
    );
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await fs.writeFile(path.join(metaArtDir, 'before.png'), pngBytes);
    await fs.writeFile(path.join(metaArtDir, 'report.md'), '# Verification Report\n\nAll checks green.\n', 'utf8');
    await fs.writeFile(
      path.join(metaRecDir, '20261224-visual-proof.md'),
      [
        '---',
        'title: Visual Proof Artifact',
        'kind: session-learning',
        'wiki: eng',
        'captured_at: "2026-12-24T12:00:00Z"',
        '---',
        '',
        '## Context',
        '',
        '![Before state](../artifacts/before.png)',
        '',
        '- [Full report](../artifacts/report.md)',
      ].join('\n'),
      'utf8',
    );
    await git(repoDir, ['add', 'guides/with-artifacts']);
    await git(repoDir, ['commit', '-m', 'docs: add provenance record with .meta/artifacts']);
    const sha = await git(repoDir, ['rev-parse', 'HEAD']);

    // Act
    const snap = await readPageRevision('eng', 'guides/with-artifacts', sha);
    const imgArtifact = await readPageMetaArtifact('eng', 'guides/with-artifacts', 'before.png', { ref: sha });
    const mdArtifact = await readPageMetaArtifact('eng', 'guides/with-artifacts', 'report.md', { ref: sha });
    const traversalErr = await readPageMetaArtifact(
      'eng',
      'guides/with-artifacts',
      '../records/20261224-visual-proof.md',
      {
        ref: sha,
      },
    ).catch((err: unknown) => err);

    // Assert
    expect(snap?.metaRecords).toHaveLength(1);
    const html = snap!.metaRecords[0].html;
    expect(html).toContain(`src="/api/doc/eng/guides/with-artifacts/meta/artifacts/before.png?rev=${sha}"`);
    expect(html).toContain(`href="/api/doc/eng/guides/with-artifacts/meta/artifacts/report.md?rev=${sha}"`);
    expect(imgArtifact).not.toBeNull();
    expect(imgArtifact!.contentType).toBe('image/png');
    expect(Buffer.from(imgArtifact!.bytes)).toEqual(pngBytes);
    expect(mdArtifact).not.toBeNull();
    expect(mdArtifact!.contentType).toBe('text/markdown; charset=utf-8');
    expect(Buffer.from(mdArtifact!.bytes).toString('utf8')).toContain('All checks green.');
    expect(traversalErr).toBeInstanceOf(Error);
  });

  it('when viewing a pre-migration revision where a directory article was a flat file beside a folder index.md, then it renders the flat article rather than the parent folder index', async () => {
    // Arrange: pre-migration flat file sitting beside a parent folder index.md and folder .meta/
    await fs.mkdir(path.join(repoDir, 'collections', 'typescript', '.meta', 'records'), { recursive: true });
    await fs.writeFile(
      path.join(repoDir, 'collections', 'typescript', 'index.md'),
      '---\ntitle: TypeScript Index\ntags: [overview]\n---\n# TypeScript Recipes\n\nParent folder index.\n',
      'utf8',
    );
    await fs.writeFile(
      path.join(repoDir, 'collections', 'typescript', '.meta', 'records', '20261201-index-note.md'),
      '---\ntitle: Folder Index Note\nkind: session-learning\n---\nOnly for the folder index.\n',
      'utf8',
    );
    await fs.writeFile(
      path.join(repoDir, 'collections', 'typescript', 'gitlab-ci.md'),
      '---\ntitle: GitLab CI\ntags: [ci]\n---\n# GitLab CI\n\nOriginal flat GitLab CI recipe.\n',
      'utf8',
    );
    await git(repoDir, ['add', '-A']);
    await git(repoDir, ['commit', '-m', 'seed flat pre-migration article']);
    const flatSha = await git(repoDir, ['rev-parse', 'HEAD']);

    // Migrate to directory layout
    await fs.mkdir(path.join(repoDir, 'typescript', 'gitlab-ci'), { recursive: true });
    await git(repoDir, ['mv', 'collections/typescript/gitlab-ci.md', 'typescript/gitlab-ci/index.md']);
    await git(repoDir, ['commit', '-m', 'migrate gitlab-ci to directory layout']);

    // Act
    const history = await listPageHistory('eng', 'typescript/gitlab-ci');
    const snap = await readPageRevision('eng', 'typescript/gitlab-ci', flatSha);

    // Assert: pure R100 migration rename commit is filtered out, leaving the flat authoring commit
    expect(history.map((r) => r.sha)).toEqual([flatSha]);
    expect(snap).not.toBeNull();
    expect(snap!.doc.title).toBe('GitLab CI');
    expect(snap!.doc.html).toContain('Original flat GitLab CI recipe.');
    expect(snap!.doc.html).not.toContain('Parent folder index.');
    expect(snap!.metaRecords).toEqual([]);
  });
});

// helpers ---------------------------------------------------------------------

async function git(cwd: string, args: string[]): Promise<string> {
  const res = await defaultCommandRunner('git', args, { cwd });
  if (res.exitCode !== 0) throw new Error(`git ${args.join(' ')} failed: ${res.stderr}`);
  return res.stdout.trim();
}
