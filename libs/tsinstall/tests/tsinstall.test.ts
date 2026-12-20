import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectBinaryShims, detectInstallMethod, installGlobalPackage } from '../src/index';

describe('@diffwiki/tsinstall', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'diffwiki-tsinstall-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('detects package-manager and workspace install methods from script path', () => {
    // Arrange & Act & Assert
    expect(detectInstallMethod('/repo/apps/diffwiki/dist/bin.js', '/apps/diffwiki/dist/bin.js')).toBe(
      'workspace-local',
    );
    expect(detectInstallMethod('/home/u/.bun/install/global/node_modules/diffwiki/dist/bin.js')).toBe('bun-global');
    expect(detectInstallMethod('/home/u/.local/share/pnpm/global/5/node_modules/diffwiki/dist/bin.js')).toBe(
      'pnpm-global',
    );
    expect(detectInstallMethod('/home/u/.npm/_npx/123/node_modules/diffwiki/dist/bin.js')).toBe('npx-ephemeral');
    expect(detectInstallMethod('/usr/local/lib/node_modules/diffwiki/dist/bin.js')).toBe('npm-global');
  });

  it('detects conflicting shims on PATH and scopes activePath to PATH entries', async () => {
    // Arrange
    const dirA = path.join(tmpDir, 'bin-a');
    const dirB = path.join(tmpDir, 'bin-b');
    await fs.mkdir(dirA, { recursive: true });
    await fs.mkdir(dirB, { recursive: true });
    await fs.writeFile(path.join(dirA, 'demo-cli'), '#!/bin/sh\necho 1.0.0\n', { mode: 0o755 });
    await fs.writeFile(path.join(dirB, 'demo-cli'), '#!/bin/sh\necho 2.0.0\n', { mode: 0o755 });

    // Act
    const report = await detectBinaryShims('demo-cli', {
      pathEnv: [dirA, dirB].join(path.delimiter),
      scanOnlyPath: true,
    });

    // Assert
    expect(report.activePath).toBe(path.join(dirA, 'demo-cli'));
    expect(report.conflicts.map((c) => c.version)).toEqual(['1.0.0', '2.0.0']);
  });

  it('previews global package install without executing on dryRun', async () => {
    // Arrange & Act
    const result = await installGlobalPackage({
      pkgName: 'diffwiki',
      target: 'latest',
      method: 'bun-global',
      dryRun: true,
    });

    // Assert
    expect(result.executed).toBe(false);
    expect(result.skippedReason).toBe('dry-run');
    expect(result.command).toEqual(['bun', 'add', '-g', 'diffwiki@latest']);
  });
});
