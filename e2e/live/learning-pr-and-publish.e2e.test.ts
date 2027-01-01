import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addWiki,
  discardDraftArticle,
  listPageHistory,
  publishPage,
  pushLearningTopic,
  WikiReadOnlyError,
  writeDraftArticle,
  type WikiEntry,
} from 'diffwiki-core';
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
let publishedCleanupSlug: string | undefined;
const prevHome = process.env.DIFFWIKI_HOME;

beforeAll(async () => {
  ctx = await createLiveRunContext('phase4');
  process.env.DIFFWIKI_HOME = ctx.homeDir;
  entry = await addWiki({ target: ctx.repo, slug: 'live-lpr' });
  await runCmdChecked('git', ['config', 'user.name', 'diffwiki-e2e'], { cwd: entry.repoRoot });
  await runCmdChecked('git', ['config', 'user.email', 'diffwiki-e2e@users.noreply.github.com'], {
    cwd: entry.repoRoot,
  });
}, 60_000);

afterAll(async () => {
  try {
    // Clean up any test article published to main during live publish test so diffwiki-e2e main stays spotless.
    if (ctx && publishedCleanupSlug && entry) {
      const cleanupDir = path.join(ctx.workDir, 'cleanup-main');
      await runCmdChecked('git', ['clone', '-b', 'main', ctx.remoteUrl, cleanupDir]);
      await runCmdChecked('git', ['config', 'user.name', 'diffwiki-e2e'], { cwd: cleanupDir });
      await runCmdChecked('git', ['config', 'user.email', 'diffwiki-e2e@users.noreply.github.com'], {
        cwd: cleanupDir,
      });
      const targetDir = path.join(cleanupDir, publishedCleanupSlug);
      await runCmd('git', ['rm', '-rf', '--ignore-unmatch', '--', publishedCleanupSlug], { cwd: cleanupDir });
      await fs.rm(targetDir, { recursive: true, force: true });
      const dirty = await runCmd('git', ['status', '--porcelain'], { cwd: cleanupDir });
      if (dirty.stdout.trim()) {
        await runCmdChecked('git', ['commit', '-m', `chore(e2e): clean up ${publishedCleanupSlug}`], {
          cwd: cleanupDir,
        });
        await runCmdChecked('git', ['push', 'origin', 'main'], { cwd: cleanupDir });
      }
    }
  } finally {
    if (prevHome === undefined) delete process.env.DIFFWIKI_HOME;
    else process.env.DIFFWIKI_HOME = prevHome;
    if (ctx) await cleanupLiveRunContext(ctx);
  }
}, 90_000);

// e2e -------------------------------------------------------------------------

describe('given a live run-scoped rolling learning/<run-topic> PR and personal branch on difflab-io/diffwiki-e2e', () => {
  let topic: string;
  let branch: string;
  let prNumber: number;

  it('when a human commits to learning/<run-topic> and an agent appends later, then live GitHub PR preserves both commits with agent trailers', async () => {
    // Arrange
    topic = `${ctx.runId}-recipes`;
    branch = `learning/${topic}`;
    ctx.createdBranches.add(branch);

    const first = await writeDraftArticle('live-lpr', `recipes/${ctx.runId}-item-a`, {
      selector: { scope: 'learning', topic },
      create: true,
      title: 'Live Learning Item A',
      body: '# Live Learning Item A\n\nInitial agent learning.\n',
      message: `docs(${topic}): add item A`,
      source: 'local',
      sessionId: `${ctx.runId}-s1`,
    });
    expect(first.pushed).toBe(true);
    expect(first.prNumber).toBeDefined();
    prNumber = first.prNumber!;
    ctx.createdPrNumbers.add(prNumber);

    // Simulate a human collaborator editing the same live learning/<topic> branch directly
    const humanDir = path.join(ctx.workDir, 'human-clone');
    await runCmdChecked('git', ['clone', '-b', branch, ctx.remoteUrl, humanDir]);
    await runCmdChecked('git', ['config', 'user.name', 'Human Reviewer'], { cwd: humanDir });
    await runCmdChecked('git', ['config', 'user.email', 'human@example.test'], { cwd: humanDir });
    const humanArticleDir = path.join(humanDir, 'recipes', `${ctx.runId}-human-edit`);
    await fs.mkdir(humanArticleDir, { recursive: true });
    await fs.writeFile(
      path.join(humanArticleDir, 'index.md'),
      '---\ntitle: Human Edit\ntags: [recipe]\n---\n\n# Human Edit\n\nHuman prose that must survive.\n',
      'utf8',
    );
    await runCmdChecked('git', ['add', '-A'], { cwd: humanDir });
    await runCmdChecked('git', ['commit', '-m', `docs(${topic}): human refinement`], { cwd: humanDir });
    await runCmdChecked('git', ['push', 'origin', branch], { cwd: humanDir });

    // Act: agent appends a second learning commit via pushLearningTopic
    const agentArticleDir = path.join(entry.path, 'recipes', `${ctx.runId}-item-b`);
    await fs.mkdir(agentArticleDir, { recursive: true });
    await fs.writeFile(
      path.join(agentArticleDir, 'index.md'),
      '---\ntitle: Live Learning Item B\ntags: [recipe]\n---\n\n# Live Learning Item B\n\nSecond session learning.\n',
      'utf8',
    );
    const second = await pushLearningTopic('live-lpr', {
      topic,
      paths: [`recipes/${ctx.runId}-item-b`],
      message: `docs(${topic}): append item B`,
      source: 'remote',
      sessionId: `${ctx.runId}-s2`,
    });

    const prView = await runCmdChecked(
      'gh',
      ['pr', 'view', String(prNumber), '--repo', ctx.repo, '--json', 'number,url,state,commits,files'],
      { cwd: entry.repoRoot },
    );
    const prJson = JSON.parse(prView.stdout) as {
      number: number;
      url: string;
      state: string;
      commits: Array<{ messageHeadline: string; messageBody: string }>;
      files: Array<{ path: string }>;
    };

    await writeLiveArtifact('phase3-rolling-pr.json', `${JSON.stringify(prJson, null, 2)}\n`);

    // Assert
    expect(second.pushed).toBe(true);
    expect(second.prCreated).toBe(false);
    expect(second.prNumber).toBe(prNumber);
    const filePaths = prJson.files.map((f) => f.path);
    expect(filePaths).toContain(`recipes/${ctx.runId}-item-a/index.md`);
    expect(filePaths).toContain(`recipes/${ctx.runId}-human-edit/index.md`);
    expect(filePaths).toContain(`recipes/${ctx.runId}-item-b/index.md`);
    const commitBodies = prJson.commits.map((c) => `${c.messageHeadline}\n${c.messageBody}`).join('\n');
    expect(commitBodies).toContain('human refinement');
    expect(commitBodies).toContain(`Diffwiki-Session: ${ctx.runId}-s1`);
    expect(commitBodies).toContain(`Diffwiki-Session: ${ctx.runId}-s2`);
  }, 90_000);

  it('when publishing one page via publishPage --pr <n>, then publish/<slug> merges to main, origin/main merges forward into learning/<run-topic>, and live gh pr view --json files no longer lists <slug>', async () => {
    // Arrange
    const slugToPublish = `recipes/${ctx.runId}-item-a`;
    publishedCleanupSlug = slugToPublish;

    const beforeView = JSON.parse(
      (
        await runCmdChecked('gh', ['pr', 'view', String(prNumber), '--repo', ctx.repo, '--json', 'number,url,files'], {
          cwd: entry.repoRoot,
        })
      ).stdout,
    ) as { files: Array<{ path: string }> };
    expect(beforeView.files.some((f) => f.path.startsWith(`${slugToPublish}/`))).toBe(true);

    // Act
    const published = await publishPage('live-lpr', slugToPublish, {
      selector: { scope: 'pr', prNumber },
      message: `docs(e2e): single-page publish ${slugToPublish}`,
    });

    // GitHub recomputes PR diffs asynchronously after a merge commit is pushed; poll briefly until updated.
    let afterView: { number: number; url: string; state: string; files: Array<{ path: string }> } = {
      number: prNumber,
      url: '',
      state: 'OPEN',
      files: [],
    };
    for (let attempt = 0; attempt < 10; attempt++) {
      afterView = JSON.parse(
        (
          await runCmdChecked(
            'gh',
            ['pr', 'view', String(prNumber), '--repo', ctx.repo, '--json', 'number,url,state,files'],
            { cwd: entry.repoRoot },
          )
        ).stdout,
      ) as { number: number; url: string; state: string; files: Array<{ path: string }> };
      if (!afterView.files.some((f) => f.path.startsWith(`${slugToPublish}/`))) break;
      await new Promise((r) => setTimeout(r, 1500));
    }

    await writeLiveArtifact(
      'phase4-single-page-publish.json',
      `${JSON.stringify({ published, learningPrFilesBefore: beforeView.files.map((f) => f.path), learningPrFilesAfter: afterView.files.map((f) => f.path) }, null, 2)}\n`,
    );

    // Assert
    expect(published.status).toBe('published');
    expect(published.prNumber).toBeDefined();
    expect(published.reconciledLearningBranches).toContain(branch);
    expect(afterView.state).toBe('OPEN');
    expect(afterView.files.some((f) => f.path.startsWith(`${slugToPublish}/`))).toBe(false);
    expect(afterView.files.some((f) => f.path === `recipes/${ctx.runId}-item-b/index.md`)).toBe(true);
  }, 120_000);

  it('when discarding the remaining articles from learning/<run-topic>, then the live GitHub PR closes cleanly', async () => {
    // Act: discard remaining two articles on PR (item-a was already dropped by reconciliation!)
    const d1 = await discardDraftArticle('live-lpr', `recipes/${ctx.runId}-human-edit`, {
      selector: { scope: 'pr', prNumber },
    });
    const d2 = await discardDraftArticle('live-lpr', `recipes/${ctx.runId}-item-b`, {
      selector: { scope: 'pr', prNumber },
    });

    const prView = await runCmdChecked(
      'gh',
      ['pr', 'view', String(prNumber), '--repo', ctx.repo, '--json', 'number,url,state,files'],
      { cwd: entry.repoRoot },
    );
    const prJson = JSON.parse(prView.stdout) as { number: number; url: string; state: string; files: unknown[] };
    await writeLiveArtifact(
      'phase3-discard-close.json',
      `${JSON.stringify({ discards: [d1, d2], prAfter: prJson }, null, 2)}\n`,
    );

    // Assert
    expect(d1.prClosed).toBe(false);
    expect(d2.prClosed).toBe(true);
    expect(prJson.state).toBe('CLOSED');
  }, 90_000);

  it('when opening the repo without push access, then writes reject with WikiReadOnlyError while history reading succeeds', async () => {
    // Arrange: clone as read-only via stub forge with canPush() = false
    const roForge = {
      kind: 'github' as const,
      repoSlug: ctx.repo,
      remoteUrl: ctx.remoteUrl,
      ensureAvailable: async () => undefined,
      canPush: async () => false,
      resolveDefaultUser: async () => 'outsider',
      findOpenChangeRequest: async () => null,
      listOpenChangeRequests: async () => [],
      createChangeRequest: async () => {
        throw new Error('must not create PR');
      },
      updateChangeRequest: async () => undefined,
      squashMergeChangeRequest: async () => undefined,
      closeChangeRequest: async () => undefined,
    };
    const roHome = path.join(ctx.workDir, 'ro-home');
    process.env.DIFFWIKI_HOME = roHome;
    try {
      const roEntry = await addWiki({ target: ctx.repo, slug: 'ro-live', forge: roForge });
      expect(roEntry.writable).toBe(false);

      // Act & Assert: write/publish rejected, history reading succeeds
      await expect(
        writeDraftArticle('ro-live', 'recipes/setup', {
          selector: { scope: 'personal' },
          body: '# Unauthorized\n',
          forge: roForge,
        }),
      ).rejects.toThrow(WikiReadOnlyError);
      const history = await listPageHistory('ro-live', 'recipes/setup');
      expect(history.length).toBeGreaterThan(0);
    } finally {
      process.env.DIFFWIKI_HOME = ctx.homeDir;
    }
  }, 60_000);
});
