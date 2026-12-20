import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { atomicWriteFile, isExecutable, safeRealpath } from '../src/fsx';
import { defineMigration, defineMigrationContext, runMigrationPipeline } from '../src/migrations';
import { hasCommand } from '../src/processx';
import { compareSemver, maxSemver, parseSemver } from '../src/semver';

describe('@diffwiki/tsutils', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'diffwiki-tsutils-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('parses, compares, and computes max SemVer strings', () => {
    // Arrange
    const versions = ['0.20.0', '0.23.0-rc.1', '0.23.0', '1.0.0'];

    // Act
    const parsed = parseSemver('v0.23.0-rc.1');
    const preVsFinal = compareSemver('0.23.0-rc.1', '0.23.0');
    const highest = maxSemver(versions[0], ...versions.slice(1));

    // Assert
    expect(parsed).toEqual({ major: 0, minor: 23, patch: 0, prerelease: ['rc', 1] });
    expect(preVsFinal).toBeLessThan(0);
    expect(highest).toBe('1.0.0');
  });

  it('supports atomicWriteFile, isExecutable, safeRealpath, and hasCommand', async () => {
    // Arrange
    const script = path.join(tmpDir, 'tool.sh');

    // Act
    await atomicWriteFile(script, '#!/bin/sh\necho ok\n');
    await fs.chmod(script, 0o755);
    const execOk = await isExecutable(script);
    const resolved = await safeRealpath(script);
    const missingResolved = await safeRealpath(path.join(tmpDir, 'does-not-exist'));
    const nodePresent = await hasCommand('node');

    // Assert
    expect(execOk).toBe(true);
    expect(resolved).toBe(await fs.realpath(script));
    expect(missingResolved).toBe(path.resolve(tmpDir, 'does-not-exist'));
    expect(nodePresent).toBe(true);
  });

  it('builds custom migration contexts via defineMigrationContext and rolls back on failure', async () => {
    // Arrange
    const state = { records: [] as string[], rolledBack: [] as string[] };
    const contextFactory = defineMigrationContext<{ records: string[]; rolledBack: string[] }, { tag: string }>(
      (base) => ({ tag: `${base.fromVersion}->${base.toVersion}` }),
    );
    const step1 = defineMigration<ReturnType<typeof contextFactory.build>, string>({
      id: 'step-1',
      fromVersion: '0.1.0',
      toVersion: '0.2.0',
      async apply(ctx) {
        ctx.state.records.push(`apply:${ctx.tag}`);
        return 'ok';
      },
      async rollback(ctx) {
        ctx.state.rolledBack.push('step-1');
      },
    });
    const step2 = defineMigration<ReturnType<typeof contextFactory.build>, string>({
      id: 'step-2',
      fromVersion: '0.1.0',
      toVersion: '0.3.0',
      async apply(ctx) {
        ctx.state.records.push(`apply:${ctx.tag}`);
        throw new Error('boom');
      },
      async rollback(ctx) {
        ctx.state.rolledBack.push('step-2');
      },
    });

    // Act & Assert
    await expect(
      runMigrationPipeline({
        currentVersion: '0.1.0',
        targetVersion: '0.3.0',
        appliedIds: new Set(),
        migrations: [step1, step2],
        state,
        contextFactory,
      }),
    ).rejects.toThrow('boom');
    expect(state.records).toEqual(['apply:0.1.0->0.2.0', 'apply:0.2.0->0.3.0']);
    expect(state.rolledBack).toEqual(['step-2', 'step-1']);
  });
});
