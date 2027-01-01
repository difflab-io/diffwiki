import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addWiki,
  defaultCommandRunner,
  discardDraftArticle,
  listDrafts,
  pushLearningTopic,
  pushWiki,
  syncWiki,
  writeDraftArticle,
  type CommandRunner,
  type ForgeAdapter,
  type ForgeChangeRequest,
  type ForgeChangeRequestSummary,
  type WikiEntry,
} from 'diffwiki-core';
import { run } from './helpers';

// fixtures --------------------------------------------------------------------

interface StubPr {
  number: number;
  url: string;
  headBranch: string;
  baseBranch: string;
  title: string;
  body: string;
  open: boolean;
}

class MemoryForge implements ForgeAdapter {
  readonly kind = 'github' as const;
  readonly repoSlug = 'acme/team-wiki';
  readonly remoteUrl = 'https://github.com/acme/team-wiki.git';
  prs: StubPr[] = [];
  nextNumber = 100;

  async ensureAvailable(): Promise<void> {}
  async canPush(): Promise<boolean> {
    return true;
  }
  async resolveDefaultUser(): Promise<string> {
    return 'alice';
  }
  async findOpenChangeRequest(opts: { headBranch: string; baseBranch: string }): Promise<ForgeChangeRequest | null> {
    const found = this.prs.find((p) => p.open && p.headBranch === opts.headBranch && p.baseBranch === opts.baseBranch);
    return found ? { number: found.number, url: found.url, conflictFree: true } : null;
  }
  async listOpenChangeRequests(opts: {
    headPrefix?: string;
    baseBranch: string;
  }): Promise<ForgeChangeRequestSummary[]> {
    return this.prs
      .filter(
        (p) =>
          p.open && p.baseBranch === opts.baseBranch && (!opts.headPrefix || p.headBranch.startsWith(opts.headPrefix)),
      )
      .map((p) => ({
        number: p.number,
        url: p.url,
        headBranch: p.headBranch,
        baseBranch: p.baseBranch,
        title: p.title,
        conflictFree: true,
      }));
  }
  async createChangeRequest(opts: {
    headBranch: string;
    baseBranch: string;
    title: string;
    body: string;
  }): Promise<ForgeChangeRequest> {
    const num = this.nextNumber++;
    const pr: StubPr = {
      number: num,
      url: `https://github.com/acme/team-wiki/pull/${num}`,
      headBranch: opts.headBranch,
      baseBranch: opts.baseBranch,
      title: opts.title,
      body: opts.body,
      open: true,
    };
    this.prs.push(pr);
    return { number: pr.number, url: pr.url, conflictFree: true };
  }
  async updateChangeRequest(opts: { number: number; title?: string; body?: string }): Promise<void> {
    const pr = this.prs.find((p) => p.number === opts.number);
    if (pr) {
      if (opts.title !== undefined) pr.title = opts.title;
      if (opts.body !== undefined) pr.body = opts.body;
    }
  }
  async squashMergeChangeRequest(opts: { number: number }): Promise<void> {
    const pr = this.prs.find((p) => p.number === opts.number);
    if (pr) pr.open = false;
  }
  async closeChangeRequest(opts: { number: number }): Promise<void> {
    const pr = this.prs.find((p) => p.number === opts.number);
    if (pr) pr.open = false;
  }
}

let tmpRoot: string;
let bareDir: string;
let homeDir: string;
let forge: MemoryForge;
let runner: CommandRunner;
let entry: WikiEntry;
const prevHome = process.env.DIFFWIKI_HOME;

async function git(cwd: string, args: string[]): Promise<string> {
  const res = await defaultCommandRunner('git', args, { cwd });
  if (res.exitCode !== 0) throw new Error(`git ${args.join(' ')} failed: ${res.stderr}`);
  return res.stdout.trim();
}

beforeEach(async () => {
  tmpRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-cli-lpr-')));
  bareDir = path.join(tmpRoot, 'remote.git');
  homeDir = path.join(tmpRoot, 'home');
  process.env.DIFFWIKI_HOME = homeDir;
  forge = new MemoryForge();

  await fs.mkdir(bareDir, { recursive: true });
  await git(bareDir, ['init', '--bare', '-b', 'main']);

  const seed = path.join(tmpRoot, 'seed');
  await fs.mkdir(path.join(seed, 'recipes', 'setup'), { recursive: true });
  await git(seed, ['init', '-b', 'main']);
  await git(seed, ['config', 'user.name', 'Seed']);
  await git(seed, ['config', 'user.email', 'seed@example.test']);
  await fs.writeFile(path.join(seed, 'diffwiki.yaml'), 'title: Team Wiki\npath: .\n', 'utf8');
  await fs.writeFile(
    path.join(seed, 'recipes', 'setup', 'index.md'),
    '---\ntitle: Setup\ntags: [recipe]\n---\n\n# Setup\n\nPublished setup.\n',
    'utf8',
  );
  await git(seed, ['add', '-A']);
  await git(seed, ['commit', '-m', 'seed main']);
  await git(seed, ['remote', 'add', 'origin', bareDir]);
  await git(seed, ['push', '-u', 'origin', 'main']);

  // Redirect https://github.com/acme/team-wiki.git -> local bareDir for git commands
  runner = (cmd, args, opts) => {
    const rewritten = cmd === 'git' ? args.map((a) => (a === forge.remoteUrl ? bareDir : a)) : args;
    return defaultCommandRunner(cmd, rewritten, opts);
  };

  entry = await addWiki({ target: forge.remoteUrl, slug: 'team', forge, runner });
  await git(entry.repoRoot, ['remote', 'set-url', 'origin', bareDir]);
  await git(entry.repoRoot, ['config', 'user.name', 'Alice']);
  await git(entry.repoRoot, ['config', 'user.email', 'alice@example.test']);
}, 30_000);

afterEach(async () => {
  if (prevHome === undefined) delete process.env.DIFFWIKI_HOME;
  else process.env.DIFFWIKI_HOME = prevHome;
  await fs.rm(tmpRoot, { recursive: true, force: true });
});

// e2e -------------------------------------------------------------------------

describe('given a contributor syncing personal drafts and shared topic learning PRs via CLI', () => {
  it('when creating or updating drafts without a topic flag, then edits stay on the personal branch without opening a PR', async () => {
    // Act
    const created = await run([
      'draft',
      'create',
      'team:recipes/local-note',
      '--personal',
      '-b',
      '# Local Note\n\nPrivate personal draft from local agent.\n',
      '--json',
    ]);
    const updated = await run([
      'draft',
      'update',
      'team:recipes/local-note',
      '-b',
      '# Local Note\n\nUpdated personal draft.\n',
      '--json',
    ]);

    // Assert
    expect(created.ok, created.err).toBe(true);
    expect(updated.ok, updated.err).toBe(true);
    const createdPayload = JSON.parse(created.out);
    expect(createdPayload.scope).toBe('personal');
    expect(createdPayload.branch).toMatch(/^user\//);
    expect(createdPayload.prNumber).toBeUndefined();
    expect(forge.prs).toHaveLength(0);
    const remoteHeads = await git(bareDir, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']);
    expect(remoteHeads).not.toContain('learning/');
  });

  it('when syncing or pushing personal drafts, then commits sync to the personal remote branch with no PR unless --pr is requested', async () => {
    // Arrange
    await writeDraftArticle('team', 'recipes/personal-draft', {
      selector: { scope: 'personal' },
      create: true,
      body: '# Personal Draft\n\nSynced across machines.\n',
      forge,
      runner,
    });

    // Act: default sync pushes user/<username> with zero PRs opened
    const synced = await syncWiki('team', { forge, runner });
    const bareBranches = await git(bareDir, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']);

    // Assert
    expect(synced.push?.pushed).toBe(true);
    expect(synced.push?.prNumber).toBeUndefined();
    expect(forge.prs).toHaveLength(0);
    expect(bareBranches).toContain('user/');

    // Act: explicit openPr opens a PR
    const withPr = await pushWiki('team', { openPr: true, includeDrafts: true, forge, runner });
    expect(withPr.prCreated).toBe(true);
    expect(withPr.prNumber).toBe(100);
  });

  it('when pushing multiple learning sessions for the same topic, then a single rolling PR accumulates commits with session trailers', async () => {
    // Arrange
    await fs.mkdir(path.join(entry.path, 'recipes', 'caching'), { recursive: true });
    await fs.writeFile(
      path.join(entry.path, 'recipes', 'caching', 'index.md'),
      '---\ntitle: Caching\ntags: [recipe]\n---\n\n# Caching\n\nSession one.\n',
      'utf8',
    );

    // Act: Session 1
    const first = await pushLearningTopic('team', {
      topic: 'recipes',
      paths: ['recipes/caching'],
      message: 'docs(recipes): capture caching recipe',
      sessionId: 'sess-001',
      source: 'local',
      forge,
      runner,
    });

    // Act: Session 2 on same topic
    await fs.writeFile(
      path.join(entry.path, 'recipes', 'caching', 'index.md'),
      '---\ntitle: Caching\ntags: [recipe]\n---\n\n# Caching\n\nSession one + session two.\n',
      'utf8',
    );
    const second = await pushLearningTopic('team', {
      topic: 'recipes',
      paths: ['recipes/caching'],
      message: 'docs(recipes): refine caching recipe',
      sessionId: 'sess-002',
      source: 'remote',
      forge,
      runner,
    });

    const logText = await git(bareDir, ['log', '-n', '2', 'learning/recipes', '--format=%B---']);

    // Assert
    expect(first.prCreated).toBe(true);
    expect(second.prCreated).toBe(false);
    expect(second.prNumber).toBe(first.prNumber);
    expect(forge.prs).toHaveLength(1);
    expect(logText).toContain('Diffwiki-Source: local');
    expect(logText).toContain('Diffwiki-Session: sess-001');
    expect(logText).toContain('Diffwiki-Source: remote');
    expect(logText).toContain('Diffwiki-Session: sess-002');
  });

  it('when a teammate commits to a learning topic before an agent appends, then the teammate commit survives without force-pushing', async () => {
    // Arrange: initial learning PR
    await writeDraftArticle('team', 'recipes/setup', {
      selector: { scope: 'learning', topic: 'recipes' },
      body: '# Setup\n\nAgent initial proposal.\n',
      message: 'docs(recipes): initial agent proposal',
      source: 'local',
      sessionId: 'sess-a1',
      forge,
      runner,
    });

    // Simulate a teammate committing a human edit directly to remote learning/recipes
    const humanClone = path.join(tmpRoot, 'human');
    await git(tmpRoot, ['clone', '-b', 'learning/recipes', bareDir, humanClone]);
    await git(humanClone, ['config', 'user.name', 'Bob Human']);
    await git(humanClone, ['config', 'user.email', 'bob@example.test']);
    await fs.mkdir(path.join(humanClone, 'recipes', 'human-note'), { recursive: true });
    await fs.writeFile(
      path.join(humanClone, 'recipes', 'human-note', 'index.md'),
      '---\ntitle: Human Note\ntags: [recipe]\n---\n\n# Human Note\n\nHand-written human note.\n',
      'utf8',
    );
    await git(humanClone, ['add', '-A']);
    await git(humanClone, ['commit', '-m', 'docs(recipes): human hand-edit']);
    await git(humanClone, ['push', 'origin', 'learning/recipes']);
    const humanSha = await git(humanClone, ['rev-parse', 'HEAD']);

    // Act: agent pushes a second learning article to the same topic
    await fs.mkdir(path.join(entry.path, 'recipes', 'agent-extra'), { recursive: true });
    await fs.writeFile(
      path.join(entry.path, 'recipes', 'agent-extra', 'index.md'),
      '---\ntitle: Agent Extra\ntags: [recipe]\n---\n\n# Agent Extra\n\nSecond agent note.\n',
      'utf8',
    );
    const appended = await pushLearningTopic('team', {
      topic: 'recipes',
      paths: ['recipes/agent-extra'],
      message: 'docs(recipes): append second learning',
      sessionId: 'sess-a2',
      source: 'remote',
      forge,
      runner,
    });

    // Assert: human commit is strictly an ancestor of learning/recipes (never force-pushed away)
    const isAncestor = await defaultCommandRunner(
      'git',
      ['merge-base', '--is-ancestor', humanSha, 'refs/heads/learning/recipes'],
      { cwd: bareDir },
    );
    expect(appended.pushed).toBe(true);
    expect(isAncestor.exitCode).toBe(0);
    const tree = await git(bareDir, ['ls-tree', '-r', '--name-only', 'learning/recipes']);
    expect(tree).toContain('recipes/human-note/index.md');
    expect(tree).toContain('recipes/agent-extra/index.md');
  });

  it('when discarding the last page from a learning PR, then the branch drops the page and closes the empty PR', async () => {
    // Arrange
    const written = await writeDraftArticle('team', 'recipes/disposable', {
      selector: { scope: 'learning', topic: 'recipes' },
      create: true,
      body: '# Disposable\n\nTemporary learning.\n',
      forge,
      runner,
    });
    expect(written.prNumber).toBe(100);
    const listedBefore = await listDrafts('team', { forge, runner });
    expect(listedBefore.learning[0]?.changedSlugs).toContain('recipes/disposable');

    // Act: discard the only modified article
    const discarded = await discardDraftArticle('team', 'recipes/disposable', {
      selector: { scope: 'pr', prNumber: 100 },
      forge,
      runner,
    });

    // Assert
    expect(discarded.action).toBe('deleted');
    expect(discarded.prClosed).toBe(true);
    expect(forge.prs.find((p) => p.number === 100)?.open).toBe(false);
  });
});
