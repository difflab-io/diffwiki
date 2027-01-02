import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createJsonlSink, createLibLogger } from '@diffwiki/tsutils/logx';
import { defaultCommandRunner } from '@diffwiki/tsutils/server/processx';
import { configureSync, resetSync } from '@logtape/logtape';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readProtectedProjectConfig } from './config';
import { WikiReadOnlyError } from './errors';
import type { ForgeAdapter } from './forge';
import { createCoreServices } from './index';
import { evaluateContributionAccess, UserService } from './user';
import { checkWikiWritable } from './wikis';

// fixtures --------------------------------------------------------------------

let tmpDir: string;
const prevHome = process.env.DIFFWIKI_HOME;

beforeEach(async () => {
  tmpDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-user-svc-')));
  process.env.DIFFWIKI_HOME = path.join(tmpDir, 'home');
});

afterEach(async () => {
  resetSync();
  if (prevHome === undefined) delete process.env.DIFFWIKI_HOME;
  else process.env.DIFFWIKI_HOME = prevHome;
  await fs.rm(tmpDir, { recursive: true, force: true });
});

// integration -----------------------------------------------------------------

describe('given a contributor interacting with a wiki repository', () => {
  it('when resolving user identity with an explicit login or forge profile, then the highest-priority identity is returned and logged as JSONL', async () => {
    // Arrange
    const jsonl: string[] = [];
    configureSync({
      sinks: { jsonl: createJsonlSink((line) => jsonl.push(line)) },
      loggers: [
        { category: ['test'], lowestLevel: 'debug', sinks: ['jsonl'] },
        { category: [], lowestLevel: 'fatal', sinks: [] },
      ],
    });
    const stubForge = makeStubForge({ user: 'octocat', canPush: true });
    const services = createCoreServices({
      forge: stubForge,
      logger: createLibLogger('test', 'user'),
    });

    // Act
    const explicit = await services.user.resolveIdentity({ explicitUsername: 'alice' });
    const fromForge = await services.user.resolveIdentity({ forge: stubForge });

    // Assert
    expect(explicit.username).toBe('alice');
    expect(explicit.source).toBe('explicit');
    expect(fromForge.username).toBe('octocat');
    expect(fromForge.source).toBe('forge');
    expect(jsonl.length).toBeGreaterThanOrEqual(2);
    const firstEvent = JSON.parse(jsonl[0]) as Record<string, unknown>;
    expect(firstEvent.level).toBe('debug');
    expect(firstEvent.username).toBe('alice');
  });

  it('when a user lacks write permission on a read-only wiki, then ability checks allow reading and block writes', async () => {
    // Arrange
    const repoDir = path.join(tmpDir, 'ro-repo');
    await fs.mkdir(repoDir, { recursive: true });
    await fs.writeFile(path.join(repoDir, 'diffwiki.yaml'), 'title: RO\npath: .\ncontributions:\n  mode: read-only\n');
    const userService = UserService.create({ runner: defaultCommandRunner });
    const entry = {
      slug: 'ro',
      repoRoot: repoDir,
      source: { kind: 'local' as const, defaultBranch: 'main' },
      writable: true,
    };

    // Act
    const abilities = await userService.evaluateAbilities(entry, { actor: 'alice' });
    const writeErr = await userService.assertCanWrite(entry, 'edit article', { actor: 'alice' }).catch((e) => e);

    // Assert
    expect(abilities.canRead).toBe(true);
    expect(abilities.canWrite).toBe(false);
    expect(abilities.canPublish).toBe(false);
    expect(writeErr).toBeInstanceOf(WikiReadOnlyError);
  });
});

describe('given a team wiki with contribution policies and branch rulesets', () => {
  let bareDir: string;
  let cloneDir: string;

  beforeEach(async () => {
    bareDir = path.join(tmpDir, 'remote.git');
    cloneDir = path.join(tmpDir, 'clone');
    await fs.mkdir(bareDir, { recursive: true });
    await runGit(bareDir, ['init', '--bare', '-b', 'main']);

    const seedDir = path.join(tmpDir, 'seed');
    await fs.mkdir(seedDir, { recursive: true });
    await runGit(seedDir, ['init', '-b', 'main']);
    await runGit(seedDir, ['config', 'user.name', 'Test']);
    await runGit(seedDir, ['config', 'user.email', 'test@example.test']);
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
      ].join('\n') + '\n',
      'utf8',
    );
    await runGit(seedDir, ['add', '-A']);
    await runGit(seedDir, ['commit', '-m', 'seed main policy']);
    await runGit(seedDir, ['remote', 'add', 'origin', bareDir]);
    await runGit(seedDir, ['push', '-u', 'origin', 'main']);
    await runGit(tmpDir, ['clone', bareDir, cloneDir]);
    await runGit(cloneDir, ['config', 'user.name', 'Test']);
    await runGit(cloneDir, ['config', 'user.email', 'test@example.test']);
  });

  it('when a user is not listed in the contributor allowlist, then write access is denied', async () => {
    // Arrange
    const cfg = await readProtectedProjectConfig(cloneDir);
    const stubForge = makeStubForge({ user: 'bob', canPush: true });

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

async function runGit(cwd: string, args: string[]): Promise<string> {
  const res = await defaultCommandRunner('git', args, { cwd });
  if (res.exitCode !== 0) throw new Error(`git ${args.join(' ')} failed: ${res.stderr}`);
  return res.stdout.trim();
}

function makeStubForge(opts: { user: string; canPush: boolean }): ForgeAdapter {
  return {
    kind: 'github',
    repoSlug: 'acme/team-wiki',
    remoteUrl: 'https://github.com/acme/team-wiki.git',
    ensureAvailable: async () => undefined,
    canPush: async () => opts.canPush,
    resolveDefaultUser: async () => opts.user,
    findOpenChangeRequest: async () => null,
    listOpenChangeRequests: async () => [],
    createChangeRequest: async () => {
      throw new Error('unused');
    },
    updateChangeRequest: async () => undefined,
    squashMergeChangeRequest: async () => undefined,
    closeChangeRequest: async () => undefined,
  };
}
