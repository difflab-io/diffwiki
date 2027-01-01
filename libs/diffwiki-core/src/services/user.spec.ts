import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createJsonlSink, createLibLogger } from '@diffwiki/tsutils/logx';
import { defaultCommandRunner } from '@diffwiki/tsutils/server/processx';
import { configureSync, resetSync } from '@logtape/logtape';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WikiReadOnlyError } from '../errors';
import type { ForgeAdapter } from '../forge';
import { createCoreServices } from './index';
import { UserService } from './user';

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

// helpers ---------------------------------------------------------------------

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
