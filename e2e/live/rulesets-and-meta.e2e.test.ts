import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addWiki, createMetaRecord, UserService, type WikiEntry } from 'diffwiki-core';
import {
  cleanupLiveRunContext,
  createLiveRunContext,
  runCmd,
  runCmdChecked,
  writeLiveArtifact,
  type LiveRunContext,
} from './helpers';

// fixtures --------------------------------------------------------------------

let ctx: LiveRunContext;
let entry: WikiEntry;
const prevHome = process.env.DIFFWIKI_HOME;

beforeAll(async () => {
  ctx = await createLiveRunContext('phase1');
  process.env.DIFFWIKI_HOME = ctx.homeDir;
  entry = await addWiki({ target: ctx.repo, slug: 'live-e2e' });
  await runCmdChecked('git', ['config', 'user.name', 'diffwiki-e2e'], { cwd: entry.repoRoot });
  await runCmdChecked('git', ['config', 'user.email', 'diffwiki-e2e@users.noreply.github.com'], {
    cwd: entry.repoRoot,
  });
}, 60_000);

afterAll(async () => {
  if (prevHome === undefined) delete process.env.DIFFWIKI_HOME;
  else process.env.DIFFWIKI_HOME = prevHome;
  if (ctx) await cleanupLiveRunContext(ctx);
}, 60_000);

// e2e -------------------------------------------------------------------------

describe('given a live GitHub wiki repository protected by branch rulesets', () => {
  it('when pushing an article with tracked learning records and local raw attachments, then the GitHub PR includes tracked records and excludes raw captures', async () => {
    // Arrange
    const branch = `learning/${ctx.runId}-meta`;
    ctx.createdBranches.add(branch);
    await runCmdChecked('git', ['checkout', '-B', branch, 'origin/main'], { cwd: entry.repoRoot });

    const articleSlug = `recipes/${ctx.runId}-meta-note`;
    const articleDir = path.join(entry.path, articleSlug);
    await fs.mkdir(articleDir, { recursive: true });
    await fs.writeFile(
      path.join(articleDir, 'index.md'),
      '---\ntitle: Live Meta Split Check\ntags: [recipe, e2e]\n---\n\n# Live Meta Split Check\n\nProves tracked learning records travel in PRs.\n',
      'utf8',
    );
    const trackedRec = await createMetaRecord(
      entry,
      articleSlug,
      'session-learning',
      '\n## Summary\n\nTracked learning record for live PR review.\n',
      { title: 'Tracked Provenance' },
    );
    const localRec = await createMetaRecord(
      entry,
      articleSlug,
      'session-summary',
      '\n## Summary\n\nPrivate local raw log that must stay gitignored.\n',
      { title: 'Private Session Summary' },
    );
    const attachDir = path.join(articleDir, '.meta', 'attachments', 'raw');
    await fs.mkdir(attachDir, { recursive: true });
    await fs.writeFile(path.join(attachDir, 'transcript.jsonl'), '{"secret":"do-not-commit"}\n', 'utf8');

    // Act
    await runCmdChecked('git', ['add', '-A'], { cwd: entry.repoRoot });
    await runCmdChecked('git', ['commit', '-m', `test(e2e): verify DIFF-403 meta split (${ctx.runId})`], {
      cwd: entry.repoRoot,
    });
    await runCmdChecked('git', ['push', '-u', 'origin', branch], { cwd: entry.repoRoot });
    const prOut = await runCmdChecked(
      'gh',
      [
        'pr',
        'create',
        '--repo',
        ctx.repo,
        '--base',
        'main',
        '--head',
        branch,
        '--title',
        `e2e(${ctx.runId}): DIFF-403 meta split`,
        '--body',
        'Automated live verification PR (closed in afterAll).',
      ],
      { cwd: entry.repoRoot },
    );
    const prUrl = prOut.stdout.trim();
    const prNumMatch = /\/pull\/(\d+)$/.exec(prUrl);
    expect(prNumMatch).toBeTruthy();
    const prNumber = Number(prNumMatch![1]);
    ctx.createdPrNumbers.add(prNumber);

    const viewOut = await runCmdChecked(
      'gh',
      ['pr', 'view', String(prNumber), '--repo', ctx.repo, '--json', 'number,url,state,files'],
      { cwd: entry.repoRoot },
    );
    const prJson = JSON.parse(viewOut.stdout) as {
      number: number;
      url: string;
      state: string;
      files: Array<{ path: string }>;
    };
    const prPaths = prJson.files.map((f) => f.path);

    await writeLiveArtifact(
      'phase1-meta-pr.json',
      `${JSON.stringify({ runId: ctx.runId, pr: prJson, trackedRec: path.relative(entry.repoRoot, trackedRec.path), localRec: path.relative(entry.repoRoot, localRec.path) }, null, 2)}\n`,
    );

    // Assert
    expect(prPaths).toContain(`${articleSlug}/index.md`);
    expect(prPaths).toContain(`${articleSlug}/.meta/META.md`);
    expect(prPaths).toContain(path.relative(entry.repoRoot, trackedRec.path).split(path.sep).join('/'));
    expect(prPaths.some((p) => p.includes('.meta/local/'))).toBe(false);
    expect(prPaths.some((p) => p.includes('.meta/attachments/'))).toBe(false);
  }, 60_000);

  it('when attempting to force-push a shared learning branch, then GitHub rejects the rewrite', async () => {
    // Arrange
    const branch = `learning/${ctx.runId}-ruleset`;
    ctx.createdBranches.add(branch);
    await runCmdChecked('git', ['checkout', '-B', branch, 'origin/main'], { cwd: entry.repoRoot });
    await fs.writeFile(path.join(entry.repoRoot, `${ctx.runId}-r1.txt`), 'commit 1\n', 'utf8');
    await runCmdChecked('git', ['add', '-A'], { cwd: entry.repoRoot });
    await runCmdChecked('git', ['commit', '-m', 'test(e2e): learning commit 1'], { cwd: entry.repoRoot });
    await runCmdChecked('git', ['push', '-u', 'origin', branch], { cwd: entry.repoRoot });

    // Act: amend commit and attempt force-push
    await fs.writeFile(path.join(entry.repoRoot, `${ctx.runId}-r1.txt`), 'rewritten commit 1\n', 'utf8');
    await runCmdChecked('git', ['add', '-A'], { cwd: entry.repoRoot });
    await runCmdChecked('git', ['commit', '--amend', '-m', 'test(e2e): amended learning commit'], {
      cwd: entry.repoRoot,
    });
    const forcePush = await runCmd('git', ['push', '--force', 'origin', branch], { cwd: entry.repoRoot });

    await writeLiveArtifact(
      'phase1-ruleset-learning-reject.txt',
      `branch: ${branch}\nexitCode: ${forcePush.code}\nstdout:\n${forcePush.stdout}\nstderr:\n${forcePush.stderr}\n`,
    );

    // Assert
    expect(forcePush.code).not.toBe(0);
    expect(forcePush.stderr).toMatch(/non-fast-forward|GH013|rule/i);
  }, 60_000);

  it('when pushing a rebased personal draft branch with lease protection, then GitHub accepts the update', async () => {
    // Arrange
    const branch = `user/${ctx.runId}-alice`;
    ctx.createdBranches.add(branch);
    await runCmdChecked('git', ['checkout', '-B', branch, 'origin/main'], { cwd: entry.repoRoot });
    await fs.writeFile(path.join(entry.repoRoot, `${ctx.runId}-u1.txt`), 'personal v1\n', 'utf8');
    await runCmdChecked('git', ['add', '-A'], { cwd: entry.repoRoot });
    await runCmdChecked('git', ['commit', '-m', 'test(e2e): personal draft v1'], { cwd: entry.repoRoot });
    await runCmdChecked('git', ['push', '-u', 'origin', branch], { cwd: entry.repoRoot });

    // Act: rewrite personal commit and push with --force-with-lease
    await fs.writeFile(path.join(entry.repoRoot, `${ctx.runId}-u1.txt`), 'personal v2 rebased\n', 'utf8');
    await runCmdChecked('git', ['add', '-A'], { cwd: entry.repoRoot });
    await runCmdChecked('git', ['commit', '--amend', '-m', 'test(e2e): personal draft v2 rebased'], {
      cwd: entry.repoRoot,
    });
    const pushRes = await runCmd('git', ['push', '--force-with-lease', 'origin', branch], { cwd: entry.repoRoot });

    await writeLiveArtifact(
      'phase1-ruleset-user-rebase.txt',
      `branch: ${branch}\nexitCode: ${pushRes.code}\nstdout:\n${pushRes.stdout}\nstderr:\n${pushRes.stderr}\n`,
    );

    // Assert
    expect(pushRes.code, pushRes.stderr).toBe(0);
  }, 60_000);

  it('when checking repository collaboration policies against GitHub, then branch rulesets and CODEOWNERS report aligned status', async () => {
    // Arrange / Act
    const diagnostics = await UserService.default.inspectRepositoryPolicies(entry);
    await writeLiveArtifact('phase1-doctor-governance.json', `${JSON.stringify(diagnostics, null, 2)}\n`);

    // Assert
    expect(diagnostics.some((d) => d.level === 'error')).toBe(false);
    expect(diagnostics.some((d) => d.level === 'ok' && d.message.includes('CODEOWNERS present'))).toBe(true);
    expect(diagnostics.some((d) => d.level === 'ok' && d.message.includes('ruleset (main): blocks force-pushes'))).toBe(
      true,
    );
    expect(
      diagnostics.some((d) => d.level === 'ok' && d.message.includes('ruleset (learning/**): blocks force-pushes')),
    ).toBe(true);
    expect(
      diagnostics.some((d) => d.level === 'ok' && d.message.includes('ruleset (user/**): allows --force-with-lease')),
    ).toBe(true);
  }, 60_000);
});
