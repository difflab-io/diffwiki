import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultCommandRunner } from '@diffwiki/tsutils/server/processx';
import { readProtectedProjectConfig } from '../config';
import { checkWikiWritable } from '../wikis';
import { evaluateContributionAccess, UserService } from './user';

// fixtures --------------------------------------------------------------------

let tmpDir: string;

beforeEach(async () => {
  tmpDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-policy-')));
});

afterEach(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
});

// integration -----------------------------------------------------------------

describe('given a team wiki with contribution policies on its default branch', () => {
  let bareDir: string;
  let cloneDir: string;

  beforeEach(async () => {
    bareDir = path.join(tmpDir, 'remote.git');
    cloneDir = path.join(tmpDir, 'clone');
    await fs.mkdir(bareDir, { recursive: true });
    await git(bareDir, ['init', '--bare', '-b', 'main']);

    const seedDir = path.join(tmpDir, 'seed');
    await fs.mkdir(seedDir, { recursive: true });
    await git(seedDir, ['init', '-b', 'main']);
    await git(seedDir, ['config', 'user.name', 'Test']);
    await git(seedDir, ['config', 'user.email', 'test@example.test']);
    await fs.writeFile(
      path.join(seedDir, 'diffwiki.yaml'),
      [
        'title: team-wiki',
        'path: .',
        'contributions:',
        '  mode: contributors-only',
        '  contributors:',
        '    - "@alice"',
        '    - "@difflab-io/core"',
        'learning:',
        '  branchPrefix: learning/',
        '  topics:',
        '    recipes:',
        '      - "recipes/**"',
      ].join('\n') + '\n',
      'utf8',
    );
    await git(seedDir, ['add', '-A']);
    await git(seedDir, ['commit', '-m', 'seed main policy']);
    await git(seedDir, ['remote', 'add', 'origin', bareDir]);
    await git(seedDir, ['push', '-u', 'origin', 'main']);
    await git(tmpDir, ['clone', bareDir, cloneDir]);
    await git(cloneDir, ['config', 'user.name', 'Test']);
    await git(cloneDir, ['config', 'user.email', 'test@example.test']);
  });

  it('when an unmerged branch edits diffwiki.yaml, then contribution checks still follow the protected default branch', async () => {
    // Arrange
    await git(cloneDir, ['checkout', '-b', 'user/mallory']);
    await fs.writeFile(
      path.join(cloneDir, 'diffwiki.yaml'),
      'title: team-wiki\npath: .\ncontributions:\n  mode: fork-pr\n  contributors:\n    - "@mallory"\n',
      'utf8',
    );
    await git(cloneDir, ['add', 'diffwiki.yaml']);
    await git(cloneDir, ['commit', '-m', 'attempt to loosen policy on unmerged branch']);

    // Act
    const cfg = await readProtectedProjectConfig(cloneDir);

    // Assert
    expect(cfg?.contributions?.mode).toBe('contributors-only');
    expect(cfg?.contributions?.contributors).toEqual(['@alice', '@difflab-io/core']);
    expect(cfg?.learning?.branchPrefix).toBe('learning/');
    expect(cfg?.learning?.topics).toEqual({ recipes: ['recipes/**'] });
  });

  it('when a user is not listed in the contributor allowlist, then write access is denied', async () => {
    // Arrange
    const cfg = await readProtectedProjectConfig(cloneDir);
    const stubForge = {
      kind: 'github' as const,
      repoSlug: 'difflab-io/team-wiki',
      remoteUrl: 'https://github.com/difflab-io/team-wiki.git',
      ensureAvailable: async () => undefined,
      canPush: async () => true,
      resolveDefaultUser: async () => 'bob',
      findOpenChangeRequest: async () => null,
      listOpenChangeRequests: async () => [],
      createChangeRequest: async () => {
        throw new Error('unused');
      },
      updateChangeRequest: async () => {
        throw new Error('unused');
      },
      squashMergeChangeRequest: async () => undefined,
      closeChangeRequest: async () => undefined,
    };

    // Act
    const denied = evaluateContributionAccess(cfg?.contributions, { canPush: true, actor: 'bob' });
    const allowedUser = evaluateContributionAccess(cfg?.contributions, { canPush: true, actor: 'alice' });
    const allowedTeam = evaluateContributionAccess(cfg?.contributions, {
      canPush: true,
      actor: 'carol',
      actorTeams: ['@difflab-io/core'],
    });
    const writableBob = await checkWikiWritable(
      {
        kind: 'remote',
        remoteUrl: 'https://github.com/difflab-io/team-wiki.git',
        forge: 'github',
        defaultBranch: 'main',
      },
      { forge: stubForge, repoRoot: cloneDir },
    );

    // Assert
    expect(denied.allowed).toBe(false);
    expect(denied.reason).toContain('contributions.contributors');
    expect(allowedUser.allowed).toBe(true);
    expect(allowedTeam.allowed).toBe(true);
    expect(writableBob).toBe(false);
  });

  it('when repository branch rulesets conflict with rolling learning merges or personal rebases, then policy inspection reports errors', async () => {
    // Arrange
    const runner = async (cmd: string, args: string[]) => {
      if (cmd === 'gh' && args[0] === 'api' && args[1]?.includes('/rulesets?')) {
        return {
          exitCode: 0,
          stdout: JSON.stringify([
            { id: 1, name: 'main', enforcement: 'active' },
            { id: 2, name: 'learning', enforcement: 'active' },
            { id: 3, name: 'user', enforcement: 'active' },
          ]),
          stderr: '',
        };
      }
      if (cmd === 'gh' && args[0] === 'api' && args[1]?.endsWith('/rulesets/1')) {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            id: 1,
            name: 'main',
            enforcement: 'active',
            conditions: { ref_name: { include: ['~DEFAULT_BRANCH'] } },
            rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }],
          }),
          stderr: '',
        };
      }
      if (cmd === 'gh' && args[0] === 'api' && args[1]?.endsWith('/rulesets/2')) {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            id: 2,
            name: 'learning',
            enforcement: 'active',
            conditions: { ref_name: { include: ['refs/heads/learning/**'] } },
            rules: [{ type: 'non_fast_forward' }, { type: 'required_linear_history' }],
          }),
          stderr: '',
        };
      }
      if (cmd === 'gh' && args[0] === 'api' && args[1]?.endsWith('/rulesets/3')) {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            id: 3,
            name: 'user',
            enforcement: 'active',
            conditions: { ref_name: { include: ['refs/heads/user/**'] } },
            rules: [{ type: 'non_fast_forward' }],
          }),
          stderr: '',
        };
      }
      return defaultCommandRunner(cmd, args, { cwd: cloneDir });
    };

    // Act
    const userService = UserService.create({ runner });
    const diagnostics = await userService.inspectRepositoryPolicies({
      slug: 'team-wiki',
      repoRoot: cloneDir,
      source: {
        kind: 'remote',
        remoteUrl: 'https://github.com/difflab-io/team-wiki.git',
        forge: 'github',
        defaultBranch: 'main',
      },
    });

    // Assert
    expect(diagnostics.some((d) => d.level === 'error' && d.message.includes('Require linear history'))).toBe(true);
    expect(diagnostics.some((d) => d.level === 'error' && d.message.includes('user/**'))).toBe(true);
    expect(diagnostics.some((d) => d.level === 'warn' && d.message.includes('CODEOWNERS'))).toBe(true);
  });
});

// helpers ---------------------------------------------------------------------

async function git(cwd: string, args: string[]): Promise<string> {
  const res = await defaultCommandRunner('git', args, { cwd });
  if (res.exitCode !== 0) throw new Error(`git ${args.join(' ')} failed: ${res.stderr}`);
  return res.stdout.trim();
}
