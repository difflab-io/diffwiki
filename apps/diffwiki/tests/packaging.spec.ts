import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { APP_SPEC, resolveAppLaunch } from '../src/app';
import { version } from '../src/version';

const cliRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tempDirs: string[] = [];

afterEach(() => {
  delete process.env.DIFFWIKI_APP_CMD;
  delete process.env.DIFFWIKI_APP_SPEC;
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('given the built diffwiki CLI package', () => {
  it('when inspecting dist/bin.js, then it starts with a node shebang and is executable', () => {
    // Arrange
    const binPath = path.join(cliRoot, 'dist', 'bin.js');

    // Act
    const firstLine = readFileSync(binPath, 'utf8').split('\n', 1)[0];
    const mode = statSync(binPath).mode;

    // Assert
    expect(firstLine).toBe('#!/usr/bin/env node');
    expect(mode & 0o111).toBeGreaterThan(0);
  });

  it('when running npm pack --dry-run --json, then the manifest contains only dist, templates, and package metadata', () => {
    // Arrange & Act
    const raw = execFileSync('npm', ['pack', '--dry-run', '--json'], {
      cwd: cliRoot,
      encoding: 'utf8',
    });
    const [packInfo] = JSON.parse(raw) as Array<{ files: Array<{ path: string }> }>;
    const paths = packInfo.files.map((f) => f.path);

    // Assert
    expect(paths).toContain('package.json');
    expect(paths).toContain('dist/bin.js');
    expect(paths.some((p) => p.startsWith('templates/'))).toBe(true);
    expect(paths.some((p) => p.startsWith('src/'))).toBe(false);
    expect(paths.some((p) => p.startsWith('tests/'))).toBe(false);
  });

  it('when inspecting package.json, then engines, exports, bin, and sideEffects follow standard Node CLI conventions', () => {
    // Arrange & Act
    const pkg = JSON.parse(readFileSync(path.join(cliRoot, 'package.json'), 'utf8')) as {
      type: string;
      sideEffects: boolean;
      engines: { node: string };
      bin: Record<string, string>;
      exports: Record<string, unknown>;
    };

    // Assert
    expect(pkg.type).toBe('module');
    expect(pkg.sideEffects).toBe(false);
    expect(pkg.engines.node).toBe('>=20');
    expect(pkg.bin.diffwiki).toBe('./dist/bin.js');
    expect(pkg.exports['.']).toEqual({ default: './dist/bin.js' });
    expect(pkg.exports['./package.json']).toBe('./package.json');
  });
});

describe('given resolveAppLaunch precedence', () => {
  it('when a co-installed diffwiki-app package is resolvable outside a workspace, then it launches that installed bin', () => {
    // Arrange
    const fakePkgRoot = mkdtempSync(path.join(os.tmpdir(), 'diffwiki-installed-app-'));
    tempDirs.push(fakePkgRoot);
    mkdirSync(path.join(fakePkgRoot, 'bin'), { recursive: true });
    const fakePkgJson = path.join(fakePkgRoot, 'package.json');
    const fakeExportBin = path.join(fakePkgRoot, 'bin', 'export.mjs');
    writeFileSync(fakePkgJson, '{"name":"diffwiki-app","version":"0.20.0"}\n');
    writeFileSync(fakeExportBin, '// fake export bin\n');

    // Act
    const launch = resolveAppLaunch({
      localBin: 'export.mjs',
      workspaceRoot: false,
      resolvePackage: () => fakePkgJson,
    });

    // Assert
    expect(launch).toEqual({
      cmd: 'node',
      args: [fakeExportBin],
      source: 'installed',
      spec: fakeExportBin,
    });
  });

  it('when neither workspace nor co-installed diffwiki-app is found, then it falls back to version-pinned npx', () => {
    // Arrange & Act
    const launch = resolveAppLaunch({
      workspaceRoot: false,
      resolvePackage: () => undefined,
    });

    // Assert
    expect(launch).toEqual({
      cmd: 'npx',
      args: ['-y', `diffwiki-app@${version}`],
      source: 'npx',
      spec: APP_SPEC,
    });
  });
});
