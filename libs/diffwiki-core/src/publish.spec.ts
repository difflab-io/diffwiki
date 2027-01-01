import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AmbiguousDraftError } from './errors';
import {
  defaultCommandRunner,
  type CommandRunner,
  type ForgeAdapter,
  type ForgeChangeRequest,
  type ForgeChangeRequestSummary,
} from './forge';
import { listDrafts, writeDraftArticle } from './learning-pr';
import { publishPage } from './publish';
import { addWiki } from './wikis';
import type { WikiEntry } from './types';

// fixtures --------------------------------------------------------------------

interface BarePr {
  number: number;
  url: string;
  headBranch: string;
  baseBranch: string;
  title: string;
  body: string;
  open: boolean;
}

class BareMergeForge implements ForgeAdapter {
  readonly kind = 'github' as const;
  readonly repoSlug = 'acme/publish-wiki';
  readonly remoteUrl = 'https://github.com/acme/publish-wiki.git';
  prs: BarePr[] = [];
  nextNumber = 10;
  requireReview = false;

  constructor(private readonly bareDir: string) {}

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
    const pr: BarePr = {
      number: num,
      url: `https://github.com/acme/publish-wiki/pull/${num}`,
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
    if (pr && opts.title !== undefined) pr.title = opts.title;
  }
  async squashMergeChangeRequest(opts: { number: number }): Promise<void> {
    if (this.requireReview) {
      throw new Error('PR requires at least 1 approving review before merging');
    }
    const pr = this.prs.find((p) => p.number === opts.number);
    if (!pr || !pr.open) throw new Error(`PR #${opts.number} not open`);
    // Simulate squash-merge on bare remote by advancing baseBranch to the single-page head commit.
    const shaRes = await defaultCommandRunner('git', ['rev-parse', `refs/heads/${pr.headBranch}`], {
      cwd: this.bareDir,
    });
    if (shaRes.exitCode !== 0) throw new Error(`head branch ${pr.headBranch} missing on bare remote`);
    await defaultCommandRunner('git', ['update-ref', `refs/heads/${pr.baseBranch}`, shaRes.stdout.trim()], {
      cwd: this.bareDir,
    });
    pr.open = false;
  }
  async closeChangeRequest(opts: { number: number; deleteBranch?: boolean }): Promise<void> {
    const pr = this.prs.find((p) => p.number === opts.number);
    if (pr) {
      pr.open = false;
      if (opts.deleteBranch) {
        await defaultCommandRunner('git', ['update-ref', '-d', `refs/heads/${pr.headBranch}`], { cwd: this.bareDir });
      }
    }
  }
}

let tmpRoot: string;
let bareDir: string;
let homeDir: string;
let forge: BareMergeForge;
let runner: CommandRunner;
let entry: WikiEntry;
const prevHome = process.env.DIFFWIKI_HOME;

beforeEach(async () => {
  tmpRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-pub-spec-')));
  bareDir = path.join(tmpRoot, 'remote.git');
  homeDir = path.join(tmpRoot, 'home');
  process.env.DIFFWIKI_HOME = homeDir;
  forge = new BareMergeForge(bareDir);

  await fs.mkdir(bareDir, { recursive: true });
  await git(bareDir, ['init', '--bare', '-b', 'main']);

  const seed = path.join(tmpRoot, 'seed');
  await fs.mkdir(path.join(seed, 'recipes', 'setup'), { recursive: true });
  await git(seed, ['init', '-b', 'main']);
  await git(seed, ['config', 'user.name', 'Seed']);
  await git(seed, ['config', 'user.email', 'seed@example.test']);
  await fs.writeFile(path.join(seed, 'diffwiki.yaml'), 'title: Publish Wiki\npath: .\n', 'utf8');
  await fs.writeFile(
    path.join(seed, 'recipes', 'setup', 'index.md'),
    '---\ntitle: Setup\ntags: [recipe]\n---\n\n# Setup\n\nOriginal published setup.\n',
    'utf8',
  );
  await git(seed, ['add', '-A']);
  await git(seed, ['commit', '-m', 'seed main']);
  await git(seed, ['remote', 'add', 'origin', bareDir]);
  await git(seed, ['push', '-u', 'origin', 'main']);

  runner = (cmd, args, opts) => {
    const rewritten = cmd === 'git' ? args.map((a) => (a === forge.remoteUrl ? bareDir : a)) : args;
    return defaultCommandRunner(cmd, rewritten, opts);
  };

  entry = await addWiki({ target: forge.remoteUrl, slug: 'pub', forge, runner });
  await git(entry.repoRoot, ['remote', 'set-url', 'origin', bareDir]);
  await git(entry.repoRoot, ['config', 'user.name', 'Alice']);
  await git(entry.repoRoot, ['config', 'user.email', 'alice@example.test']);
  await git(entry.repoRoot, ['checkout', '-B', 'user/alice', 'origin/main']);
}, 30_000);

afterEach(async () => {
  if (prevHome === undefined) delete process.env.DIFFWIKI_HOME;
  else process.env.DIFFWIKI_HOME = prevHome;
  await fs.rm(tmpRoot, { recursive: true, force: true });
});

// integration -----------------------------------------------------------------

describe('given an author with personal drafts and overlapping topic learning proposals', () => {
  it('when publishing one page from a personal draft, then only that page lands on main and other personal drafts remain intact', async () => {
    // Arrange: two personal drafts, plus a broken link to an unpublished page
    await writeDraftArticle('pub', 'recipes/setup', {
      selector: { scope: 'personal' },
      body: '# Setup\n\nUpdated setup linking to [Unpublished](../unpublished-page/index.md).\n',
      commit: true,
      forge,
      runner,
    });
    await writeDraftArticle('pub', 'recipes/wip-other', {
      selector: { scope: 'personal' },
      create: true,
      body: '# WIP Other\n\nDo not publish me yet.\n',
      commit: true,
      forge,
      runner,
    });

    // Act
    const result = await publishPage('pub', 'recipes/setup', {
      selector: { scope: 'personal' },
      forge,
      runner,
    });

    // Assert
    expect(result.status).toBe('published');
    expect(result.rebasedPersonalBranch).toBe(true);
    expect(result.brokenLinkWarnings.some((w) => w.includes('unpublished-page'))).toBe(true);
    const mainSetup = await git(bareDir, ['show', 'main:recipes/setup/index.md']);
    expect(mainSetup).toContain('Updated setup linking to');
    expect(mainSetup).not.toContain('status: draft');
    const mainTree = await git(bareDir, ['ls-tree', '-r', '--name-only', 'main']);
    expect(mainTree).not.toContain('recipes/wip-other/index.md');
    // Other personal draft survives on user/alice
    const personalTree = await git(entry.repoRoot, ['ls-tree', '-r', '--name-only', 'user/alice']);
    expect(personalTree).toContain('recipes/wip-other/index.md');
  });

  it('when publishing a page from a specific learning PR, then overlapping learning PRs drop that page while keeping their other edits', async () => {
    // Arrange: TWO overlapping learning PRs touching recipes/setup, plus another file in learning/recipes
    const prA = await writeDraftArticle('pub', 'recipes/setup', {
      selector: { scope: 'learning', topic: 'recipes' },
      body: '# Setup\n\nChosen version from learning/recipes.\n',
      forge,
      runner,
    });
    await writeDraftArticle('pub', 'recipes/keep-in-pr', {
      selector: { scope: 'learning', topic: 'recipes' },
      create: true,
      body: '# Keep In PR\n\nRemains pending in learning/recipes.\n',
      forge,
      runner,
    });
    const prB = await writeDraftArticle('pub', 'recipes/setup', {
      selector: { scope: 'learning', topic: 'styleguide' },
      body: '# Setup\n\nOverlapping stale version from learning/styleguide.\n',
      forge,
      runner,
    });
    await writeDraftArticle('pub', 'styleguide/lint', {
      selector: { scope: 'learning', topic: 'styleguide' },
      create: true,
      body: '# Lint Guide\n\nRemains pending in learning/styleguide.\n',
      forge,
      runner,
    });

    // Calling publish without selector when personal branch has no edit rejects with AmbiguousDraftError
    await expect(publishPage('pub', 'recipes/setup', { forge, runner })).rejects.toThrow(AmbiguousDraftError);

    // Act: explicitly publish from PR A
    const result = await publishPage('pub', 'recipes/setup', {
      selector: { scope: 'pr', prNumber: prA.prNumber! },
      forge,
      runner,
    });

    // Assert
    expect(result.status).toBe('published');
    expect(result.reconciledLearningBranches.sort()).toEqual(['learning/recipes', 'learning/styleguide']);
    const mainSetup = await git(bareDir, ['show', 'main:recipes/setup/index.md']);
    expect(mainSetup).toContain('Chosen version from learning/recipes.');

    // Neither learning PR still has recipes/setup in its diff vs main!
    const diffRecipes = await git(bareDir, ['diff', '--name-only', 'main...learning/recipes']);
    const diffStyle = await git(bareDir, ['diff', '--name-only', 'main...learning/styleguide']);
    expect(diffRecipes).not.toContain('recipes/setup');
    expect(diffRecipes).toContain('recipes/keep-in-pr/index.md');
    expect(diffStyle).not.toContain('recipes/setup');
    expect(diffStyle).toContain('styleguide/lint/index.md');
    expect(prB.prNumber).toBeDefined();
  });

  it('when publishing a page that another teammate also edited personally, then the teammate branch stays untouched and is flagged out of date', async () => {
    // Arrange: simulate Bob pushing his own personal branch user/bob
    const bobClone = path.join(tmpRoot, 'bob');
    await git(tmpRoot, ['clone', bareDir, bobClone]);
    await git(bobClone, ['config', 'user.name', 'Bob']);
    await git(bobClone, ['config', 'user.email', 'bob@example.test']);
    await git(bobClone, ['checkout', '-b', 'user/bob']);
    await fs.writeFile(
      path.join(bobClone, 'recipes', 'setup', 'index.md'),
      '---\ntitle: Setup\n---\n\n# Setup\n\nBob personal edit.\n',
      'utf8',
    );
    await git(bobClone, ['add', '-A']);
    await git(bobClone, ['commit', '-m', 'bob personal edit']);
    await git(bobClone, ['push', '-u', 'origin', 'user/bob']);
    const bobShaBefore = await git(bareDir, ['rev-parse', 'refs/heads/user/bob']);

    // Alice publishes recipes/setup
    await writeDraftArticle('pub', 'recipes/setup', {
      selector: { scope: 'personal' },
      body: '# Setup\n\nAlice published edit.\n',
      commit: true,
      forge,
      runner,
    });

    // Act
    await publishPage('pub', 'recipes/setup', { selector: { scope: 'personal' }, forge, runner });
    const bobShaAfter = await git(bareDir, ['rev-parse', 'refs/heads/user/bob']);

    // Check out-of-date detection from Bob's perspective
    await git(entry.repoRoot, ['checkout', '-B', 'user/bob', 'origin/user/bob']);
    const bobDrafts = await listDrafts('pub', { forge, runner });

    // Assert
    expect(bobShaAfter).toBe(bobShaBefore);
    expect(bobDrafts.personal.branch).toBe('user/bob');
    expect(bobDrafts.personal.behind).toBeGreaterThan(0);
    expect(bobDrafts.personal.outOfDate).toBe(true);
  });

  it('when the repository requires review before merging to main, then publishing opens a review PR and leaves main unchanged', async () => {
    // Arrange
    forge.requireReview = true;
    await writeDraftArticle('pub', 'recipes/setup', {
      selector: { scope: 'personal' },
      body: '# Setup\n\nNeeds reviewer sign-off.\n',
      commit: true,
      forge,
      runner,
    });
    const mainBefore = await git(bareDir, ['rev-parse', 'refs/heads/main']);

    // Act
    const result = await publishPage('pub', 'recipes/setup', { selector: { scope: 'personal' }, forge, runner });
    const mainAfter = await git(bareDir, ['rev-parse', 'refs/heads/main']);

    // Assert
    expect(result.status).toBe('pending-review');
    expect(result.prNumber).toBeDefined();
    expect(result.prUrl).toContain('/pull/');
    expect(mainAfter).toBe(mainBefore);
  });
});

// helpers ---------------------------------------------------------------------

async function git(cwd: string, args: string[]): Promise<string> {
  const res = await defaultCommandRunner('git', args, { cwd });
  if (res.exitCode !== 0) throw new Error(`git ${args.join(' ')} failed: ${res.stderr}`);
  return res.stdout.trim();
}
