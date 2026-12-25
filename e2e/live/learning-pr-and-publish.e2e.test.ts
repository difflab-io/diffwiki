import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addWiki, discardDraftArticle, pushLearningTopic, writeDraftArticle, type WikiEntry } from 'diffwiki-core';
import {
  cleanupLiveRunContext,
  createLiveRunContext,
  runCmdChecked,
  writeLiveArtifact,
  type LiveRunContext,
} from './helpers';

let ctx: LiveRunContext;
let entry: WikiEntry;
const prevHome = process.env.DIFFWIKI_HOME;

beforeAll(async () => {
  ctx = await createLiveRunContext('phase3');
  process.env.DIFFWIKI_HOME = ctx.homeDir;
  entry = await addWiki({ target: ctx.repo, slug: 'live-lpr' });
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

describe('given a live run-scoped rolling learning/<run-topic> PR on difflab-io/diffwiki-e2e', () => {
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

  it('when discarding all remaining articles from learning/<run-topic>, then the live GitHub PR closes cleanly', async () => {
    // Act: discard all three articles one by one (the last discard closes the live PR)
    const d1 = await discardDraftArticle('live-lpr', `recipes/${ctx.runId}-item-a`, {
      selector: { scope: 'pr', prNumber },
    });
    const d2 = await discardDraftArticle('live-lpr', `recipes/${ctx.runId}-human-edit`, {
      selector: { scope: 'pr', prNumber },
    });
    const d3 = await discardDraftArticle('live-lpr', `recipes/${ctx.runId}-item-b`, {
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
      `${JSON.stringify({ discards: [d1, d2, d3], prAfter: prJson }, null, 2)}\n`,
    );

    // Assert
    expect(d1.prClosed).toBe(false);
    expect(d2.prClosed).toBe(false);
    expect(d3.prClosed).toBe(true);
    expect(prJson.state).toBe('CLOSED');
  }, 90_000);
});
