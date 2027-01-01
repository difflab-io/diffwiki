import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addWiki, createMetaRecord, writeDraftArticle, type WikiEntry } from 'diffwiki-core';
import {
  cleanupLiveRunContext,
  createLiveRunContext,
  REPO_ROOT,
  runCmd,
  runCmdChecked,
  writeLiveArtifact,
  type LiveRunContext,
} from './helpers';

// fixtures --------------------------------------------------------------------

let ctx: LiveRunContext;
let entry: WikiEntry;
let serverProc: ChildProcess | undefined;
let baseUrl = '';
let publishedCleanupSlug: string | undefined;
const prevHome = process.env.DIFFWIKI_HOME;

async function pickFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close();
        reject(new Error('unable to allocate port'));
        return;
      }
      const port = addr.port;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function waitForHealth(url: string): Promise<void> {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {
      /* server starting */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`wiki server did not become healthy at ${url}`);
}

beforeAll(async () => {
  ctx = await createLiveRunContext('phase5');
  process.env.DIFFWIKI_HOME = ctx.homeDir;
  entry = await addWiki({ target: ctx.repo, slug: 'live-web' });
  await runCmdChecked('git', ['config', 'user.name', 'diffwiki-e2e'], { cwd: entry.repoRoot });
  await runCmdChecked('git', ['config', 'user.email', 'diffwiki-e2e@users.noreply.github.com'], {
    cwd: entry.repoRoot,
  });

  const port = await pickFreePort();
  baseUrl = `http://127.0.0.1:${port}`;
  serverProc = spawn(
    process.execPath,
    [path.join(REPO_ROOT, 'apps/wiki/bin/wiki-server.mjs'), '--port', String(port)],
    {
      cwd: REPO_ROOT,
      env: { ...process.env, DIFFWIKI_HOME: ctx.homeDir, HOST: '127.0.0.1', PORT: String(port) },
      stdio: 'pipe',
    },
  );
  await waitForHealth(baseUrl);
}, 90_000);

afterAll(async () => {
  if (serverProc && !serverProc.killed) {
    serverProc.kill('SIGTERM');
  }
  try {
    if (ctx && publishedCleanupSlug) {
      const cleanupDir = path.join(ctx.workDir, 'cleanup-web-main');
      await runCmdChecked('git', ['clone', '-b', 'main', ctx.remoteUrl, cleanupDir]);
      await runCmdChecked('git', ['config', 'user.name', 'diffwiki-e2e'], { cwd: cleanupDir });
      await runCmdChecked('git', ['config', 'user.email', 'diffwiki-e2e@users.noreply.github.com'], {
        cwd: cleanupDir,
      });
      await runCmd('git', ['rm', '-rf', '--ignore-unmatch', '--', publishedCleanupSlug], { cwd: cleanupDir });
      await fs.rm(path.join(cleanupDir, publishedCleanupSlug), { recursive: true, force: true });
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

describe('given apps/wiki connected to a local clone of difflab-io/diffwiki-e2e', () => {
  it('when editing a learning draft and publishing via the live web API, then live GitHub main updates and Version History returns the new commit with linked .meta/records', async () => {
    // Arrange: seed a learning draft with a tracked .meta/records/ provenance note
    const topic = `${ctx.runId}-web`;
    const branch = `learning/${topic}`;
    const slug = `recipes/${ctx.runId}-web-page`;
    ctx.createdBranches.add(branch);
    publishedCleanupSlug = slug;

    const created = await writeDraftArticle('live-web', slug, {
      selector: { scope: 'learning', topic },
      create: true,
      title: 'Live Web Page',
      body: '# Live Web Page\n\nInitial web draft.\n',
    });
    expect(created.prNumber).toBeDefined();
    const prNumber = created.prNumber!;
    ctx.createdPrNumbers.add(prNumber);

    // Attach a tracked structured learning record inside the learning worktree and push
    const worktreeDir = path.dirname(path.dirname(path.dirname(created.path)));
    await createMetaRecord(
      { slug: 'live-web', path: worktreeDir },
      slug,
      'session-learning',
      '\n## Summary\n\nLive web provenance record.\n',
      { title: 'Web Provenance' },
    );
    await runCmdChecked('git', ['add', '-A'], { cwd: worktreeDir });
    await runCmdChecked('git', ['commit', '-m', 'docs(web): attach provenance record'], { cwd: worktreeDir });
    await runCmdChecked('git', ['push', 'origin', `HEAD:refs/heads/${branch}`], { cwd: worktreeDir });
    const latestSha = (await runCmdChecked('git', ['rev-parse', 'HEAD'], { cwd: worktreeDir })).stdout.trim();

    // Act 1: Edit the learning draft via live HTTP PUT /api/drafts
    const putRes = await fetch(`${baseUrl}/api/drafts/live-web/${slug}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Live Web Page',
        body: '# Live Web Page\n\nEdited through live Hono web API.\n',
        selector: { scope: 'pr', prNumber },
        baseSha: latestSha,
        message: 'docs(web): edit via web API',
      }),
    });
    expect(putRes.status).toBe(200);
    const putPayload = (await putRes.json()) as { branch: string; commitSha: string; prNumber: number };

    // Act 2: Publish the single page via live HTTP POST /api/drafts/:wiki/*/publish
    const pubRes = await fetch(`${baseUrl}/api/drafts/live-web/${slug}/publish`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ selector: { scope: 'pr', prNumber } }),
    });
    expect(pubRes.status).toBe(200);
    const pubPayload = (await pubRes.json()) as { status: string; prNumber: number; prUrl: string };

    // Act 3: Read Version History + Revision snapshot via live HTTP GET /api/doc/.../history & /revisions/:sha
    const histRes = await fetch(`${baseUrl}/api/doc/live-web/${slug}/history`);
    expect(histRes.status).toBe(200);
    const histPayload = (await histRes.json()) as { revisions: Array<{ sha: string; shortSha: string }> };
    expect(histPayload.revisions.length).toBeGreaterThan(0);

    const revSha = histPayload.revisions[0].sha;
    const revRes = await fetch(`${baseUrl}/api/doc/live-web/${slug}/revisions/${revSha}`);
    expect(revRes.status).toBe(200);
    const revPayload = (await revRes.json()) as {
      doc: { html: string };
      metaRecords: Array<{ title?: string; kind: string }>;
    };

    await writeLiveArtifact(
      'phase5-web-live-sync.json',
      `${JSON.stringify({ putPayload, pubPayload, historyCount: histPayload.revisions.length, revSha, metaRecords: revPayload.metaRecords.map((r) => ({ title: r.title, kind: r.kind })) }, null, 2)}\n`,
    );

    // Assert
    expect(putPayload.branch).toBe(branch);
    expect(pubPayload.status).toBe('published');
    expect(revPayload.doc.html).toContain('Edited through live Hono web API.');
    expect(revPayload.metaRecords.some((r) => r.title === 'Web Provenance')).toBe(true);
  }, 120_000);
});
