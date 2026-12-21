import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readConfig, seedTemplates } from 'diffwiki-core';
import { findFreePort } from '../../apps/diffwiki/src/preview';
import { isAlive, probeUiHealth, waitForServer } from '../../apps/diffwiki/src/ui-server';
import { version as cliVersion } from '../../apps/diffwiki/src/version';

const execFileAsync = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const cliBin = path.resolve(here, '../../apps/diffwiki/dist/bin.js');
const fakeAppPath = path.resolve(here, './fixtures/fake-app.mjs');
const bundledTemplates = path.resolve(here, '../../apps/diffwiki/templates');
const outputsDir = path.join(repoRoot, 'e2e/outputs/update');

interface CliRun {
  ok: boolean;
  code: number;
  stdout: string;
  stderr: string;
}

async function runPackagedCli(home: string, args: string[], extraEnv: NodeJS.ProcessEnv = {}): Promise<CliRun> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DIFFWIKI_HOME: home,
    DIFFWIKI_LOG: 'debug',
    DIFFWIKI_SHIM_SCAN_ONLY_PATH: '1',
    DIFFWIKI_SKILLS_UPDATE_CMD: `${process.execPath} -e 0`,
    ...extraEnv,
  };
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [cliBin, ...args], {
      cwd: home,
      env,
      timeout: 30_000,
    });
    return { ok: true, code: 0, stdout, stderr };
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return { ok: false, code: e.code ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

async function writeScenarioArtifacts(
  name: string,
  jsonPayload: unknown,
  cliRun: CliRun,
  extraLogFile?: string,
): Promise<void> {
  await fs.mkdir(outputsDir, { recursive: true });
  await fs.writeFile(path.join(outputsDir, `${name}.json`), `${JSON.stringify(jsonPayload, null, 2)}\n`, 'utf8');

  const logEntries: Array<Record<string, unknown>> = [];
  for (const line of cliRun.stderr.split(/\r?\n/)) {
    if (!line.trim()) continue;
    logEntries.push({ timestamp: new Date().toISOString(), source: 'cli.stderr', line });
  }
  if (extraLogFile && existsSync(extraLogFile)) {
    const raw = await fs.readFile(extraLogFile, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        logEntries.push(JSON.parse(line) as Record<string, unknown>);
      } catch {
        logEntries.push({ timestamp: new Date().toISOString(), source: 'app', line });
      }
    }
  }
  await fs.writeFile(
    path.join(outputsDir, `${name}.log.jsonl`),
    `${logEntries.map((e) => JSON.stringify(e)).join('\n')}\n`,
    'utf8',
  );
  await fs.writeFile(
    path.join(outputsDir, `${name}.pretty.log`),
    [
      `=== CLI Update Scenario: ${name} ===`,
      `Exit code: ${cliRun.code} (ok=${cliRun.ok})`,
      '',
      '--- stdout ---',
      cliRun.stdout.trim() || '(empty)',
      '',
      '--- stderr / debug logs ---',
      cliRun.stderr.trim() || '(empty)',
      ...(logEntries.length > 0 ? ['', '--- structured events ---', ...logEntries.map((e) => JSON.stringify(e))] : []),
      '',
    ].join('\n'),
    'utf8',
  );
}

const built = existsSync(cliBin);

describe.skipIf(!built)('diffwiki update and migrate CLI e2e', () => {
  describe('given a stubbed installer and newly installed target binary', () => {
    let home: string;
    let tmpDir: string;
    let traceFile: string;
    let cliRun: CliRun;
    let report: {
      mode: string;
      cliVersion: string;
      install?: { executed: boolean; reExecutedBin?: string };
      migrations?: { status: string; toVersion: string; steps: Array<{ id: string }> };
    };

    beforeAll(async () => {
      // Arrange
      home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-upd-handoff-home-')));
      tmpDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-upd-handoff-bin-')));
      traceFile = path.join(tmpDir, 'trace.log');
      await fs.mkdir(path.join(home, 'collections', 'notes'), { recursive: true });
      await fs.writeFile(path.join(home, 'collections', 'notes', 'doc.md'), '# Doc\n', 'utf8');
      await fs.writeFile(path.join(home, 'config.json'), JSON.stringify({ version: '0.19.0' }, null, 2), 'utf8');

      // Stub package installer records its call before the new binary runs
      const stubInstaller = path.join(tmpDir, 'stub-install.mjs');
      await fs.writeFile(
        stubInstaller,
        [
          '#!/usr/bin/env node',
          'import fs from "node:fs";',
          `fs.appendFileSync(${JSON.stringify(traceFile)}, "installer-ran\\n");`,
        ].join('\n'),
        'utf8',
      );
      await fs.chmod(stubInstaller, 0o755);

      // Stub newly installed target binary records handoff and delegates to the real CLI with a pending test migration
      const nextBin = path.join(tmpDir, 'next-diffwiki.mjs');
      await fs.writeFile(
        nextBin,
        [
          '#!/usr/bin/env node',
          'import fs from "node:fs";',
          'import { execFileSync } from "node:child_process";',
          `fs.appendFileSync(${JSON.stringify(traceFile)}, "reexec:" + process.argv.slice(2).join(" ") + "\\n");`,
          `const out = execFileSync(process.execPath, [${JSON.stringify(cliBin)}, ...process.argv.slice(2)], {`,
          '  encoding: "utf8",',
          '  env: { ...process.env, DIFFWIKI_TEST_MIGRATION_SPEC: "collections-to-wikis:0.0.0:0.99.0" },',
          '});',
          'process.stdout.write(out);',
        ].join('\n'),
        'utf8',
      );
      await fs.chmod(nextBin, 0o755);

      // Act
      cliRun = await runPackagedCli(home, ['update', '--json'], {
        DIFFWIKI_UPDATE_INSTALL_CMD: `node ${stubInstaller}`,
        DIFFWIKI_UPDATE_NEXT_BIN: nextBin,
      });
      report = JSON.parse(cliRun.stdout);
      await writeScenarioArtifacts('reexec-handoff', { report, configAfter: await readConfig(home) }, cliRun);
    });

    afterAll(async () => {
      await fs.rm(home, { recursive: true, force: true });
      await fs.rm(tmpDir, { recursive: true, force: true });
    });

    describe('when running diffwiki update --json', () => {
      it('then the package installer runs before re-exec', async () => {
        // Assert
        const lines = (await fs.readFile(traceFile, 'utf8')).trim().split('\n');
        expect(cliRun.ok, cliRun.stderr).toBe(true);
        expect(lines[0]).toBe('installer-ran');
        expect(lines[1]).toContain('reexec:update --skip-install');
        expect(report.install?.executed).toBe(true);
      });

      it('then the newly installed binary runs --skip-install and executes its pending migration script', async () => {
        // Assert
        expect(report.migrations?.status).toBe('migrated');
        expect(existsSync(path.join(home, 'migrated', 'collections', 'notes', 'doc.md'))).toBe(true);
        expect(existsSync(path.join(home, 'collections', 'notes', 'doc.md'))).toBe(true);
      });

      it('then the JSON report records the upgraded version and applied migration IDs', async () => {
        // Assert
        expect(report.migrations?.toVersion).toBe('0.99.0');
        expect(report.migrations?.steps.map((s) => s.id)).toEqual([
          'first-class-wikis',
          'article-dirs-and-colocated-meta',
          'collections-to-wikis',
        ]);
        expect((await readConfig(home)).version).toBe('0.99.0');
      });
    });
  });

  describe('given a stale running fake-app UI plus unmodified and custom templates and skills updater', () => {
    let home: string;
    let skillsTraceFile: string;
    let appLogFile: string;
    let port: number;
    let oldPid: number;
    let updateRun: CliRun;
    let updateReport: {
      ui?: {
        action: string;
        state?: { pid: number; port: number; url: string };
        health?: { version?: string; home?: string };
      };
      templates?: { updated: string[]; keptCustom: string[] };
      skills?: { command: string[]; executed: boolean; error?: string };
    };
    let doctorReport: { ok: boolean; diagnostics: Array<{ level: string; message: string }> };

    beforeAll(async () => {
      // Arrange
      home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-upd-skip-home-')));
      skillsTraceFile = path.join(home, 'skills-update.trace');
      appLogFile = path.join(home, 'fake-app.log.jsonl');
      port = await findFreePort(4650);

      // Stub `npx skills update` command so E2E verifies delegation without network calls
      const stubSkills = path.join(home, 'stub-skills-update.mjs');
      await fs.writeFile(
        stubSkills,
        [
          '#!/usr/bin/env node',
          'import fs from "node:fs";',
          `fs.writeFileSync(${JSON.stringify(skillsTraceFile)}, "skills-updated\\n");`,
        ].join('\n'),
        'utf8',
      );
      await fs.chmod(stubSkills, 0o755);

      // Seed templates and record baselines, then simulate old unmodified guide + user-edited recipe
      const prevHome = process.env.DIFFWIKI_HOME;
      process.env.DIFFWIKI_HOME = home;
      try {
        await seedTemplates(bundledTemplates, { cliVersion: '0.18.0' });
        const cfg = await readConfig(home);
        const guidePath = path.join(home, 'templates', 'guide-template.md');
        const recipePath = path.join(home, 'templates', 'recipe-template.md');
        const oldGuide = '# Old bundled guide\n';
        await fs.writeFile(guidePath, oldGuide, 'utf8');
        const crypto = await import('node:crypto');
        const oldGuideHash = crypto.createHash('sha256').update(oldGuide).digest('hex');
        const nextChecksums: Record<string, { sha256: string; cliVersion?: string; updatedAt: string }> = {
          ...cfg.assetChecksums,
          'templates/guide-template.md': {
            sha256: oldGuideHash,
            cliVersion: '0.18.0',
            updatedAt: new Date().toISOString(),
          },
        };
        await fs.writeFile(recipePath, '# My custom recipe template\n', 'utf8');

        await fs.writeFile(
          path.join(home, 'config.json'),
          JSON.stringify({ ...cfg, version: cliVersion, assetChecksums: nextChecksums }, null, 2),
          'utf8',
        );
      } finally {
        if (prevHome === undefined) delete process.env.DIFFWIKI_HOME;
        else process.env.DIFFWIKI_HOME = prevHome;
      }

      // Spawn a stale fake-app reporting version 0.18.0 and a different temp DIFFWIKI_HOME
      const staleChild = spawn(process.execPath, [fakeAppPath, '--port', String(port)], {
        env: {
          ...process.env,
          FAKE_APP_VERSION: '0.18.0',
          FAKE_APP_HOME: '/tmp/stale-home',
          FAKE_APP_LOG_FILE: appLogFile,
        },
        detached: true,
        stdio: 'ignore',
      });
      staleChild.unref();
      oldPid = staleChild.pid!;
      await waitForServer(`http://127.0.0.1:${port}`, 10_000);
      await fs.writeFile(
        path.join(home, 'ui.json'),
        JSON.stringify({
          pid: oldPid,
          port,
          url: `http://127.0.0.1:${port}`,
          startedAt: '2026-01-01T00:00:00Z',
          version: '0.18.0',
          home: '/tmp/stale-home',
        }),
        'utf8',
      );

      // Act
      updateRun = await runPackagedCli(home, ['update', '--skip-install', '--json'], {
        DIFFWIKI_APP_CMD: `node ${fakeAppPath}`,
        DIFFWIKI_SKILLS_UPDATE_CMD: `${process.execPath} ${stubSkills}`,
        FAKE_APP_LOG_FILE: appLogFile,
      });
      updateReport = JSON.parse(updateRun.stdout);

      const doctorRun = await runPackagedCli(home, ['doctor', '--json'], {
        DIFFWIKI_APP_CMD: `node ${fakeAppPath}`,
        PATH: '/usr/bin:/bin',
      });
      doctorReport = JSON.parse(doctorRun.stdout);

      await writeScenarioArtifacts('skip-install-reconcile', { updateReport, doctorReport }, updateRun, appLogFile);
    }, 30_000);

    afterAll(async () => {
      await runPackagedCli(home, ['ui', 'down']).catch(() => undefined);
      await fs.rm(home, { recursive: true, force: true });
    });

    describe('when running diffwiki update --skip-install --json', () => {
      it('then the stale UI process stops and a replacement starts on the same port', () => {
        // Assert
        expect(updateRun.ok, updateRun.stderr).toBe(true);
        expect(updateReport.ui?.action).toBe('restarted');
        expect(updateReport.ui?.state?.port).toBe(port);
        expect(updateReport.ui?.state?.pid).not.toBe(oldPid);
        expect(isAlive(oldPid)).toBe(false);
      });

      it('then GET /api/health on the restarted UI matches the current CLI version and DIFFWIKI_HOME', async () => {
        // Assert
        const health = await probeUiHealth(`http://127.0.0.1:${port}`);
        expect(health?.ok).toBe(true);
        expect(health?.version).toBe(cliVersion);
        expect(health?.home).toBe(home);
      });

      it('then unmodified templates refresh and skills update delegates to npx skills', async () => {
        // Assert
        expect(updateReport.templates?.updated).toContain('guide-template.md');
        const expectedGuide = await fs.readFile(path.join(bundledTemplates, 'guide-template.md'), 'utf8');
        expect(await fs.readFile(path.join(home, 'templates', 'guide-template.md'), 'utf8')).toBe(expectedGuide);
        expect(updateReport.skills?.executed).toBe(true);
        expect((await fs.readFile(skillsTraceFile, 'utf8')).trim()).toBe('skills-updated');
      });

      it('then user-edited templates stay intact and report as keptCustom', async () => {
        // Assert
        expect(updateReport.templates?.keptCustom).toContain('recipe-template.md');
        expect(await fs.readFile(path.join(home, 'templates', 'recipe-template.md'), 'utf8')).toBe(
          '# My custom recipe template\n',
        );
      });

      it('then diffwiki doctor --json reports all checks ok on the converged home', () => {
        // Assert
        expect(doctorReport.ok).toBe(true);
        expect(doctorReport.diagnostics.some((d) => d.level === 'error')).toBe(false);
        expect(doctorReport.diagnostics.some((d) => d.message.includes('UI server running'))).toBe(true);
      });
    });
  });

  describe('given multiple diffwiki shims on PATH and a stale running fake-app', () => {
    let home: string;
    let shimDirA: string;
    let shimDirB: string;
    let fakePath: string;
    let port: number;
    let stalePid: number;

    beforeAll(async () => {
      // Arrange
      home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-upd-shims-home-')));
      shimDirA = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-shim-a-')));
      shimDirB = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-shim-b-')));
      await fs.writeFile(path.join(shimDirA, 'diffwiki'), '#!/bin/sh\necho "0.20.0"\n', 'utf8');
      await fs.writeFile(path.join(shimDirB, 'diffwiki'), '#!/bin/sh\necho "0.18.0"\n', 'utf8');
      await fs.chmod(path.join(shimDirA, 'diffwiki'), 0o755);
      await fs.chmod(path.join(shimDirB, 'diffwiki'), 0o755);
      fakePath = [shimDirA, shimDirB, '/usr/bin', '/bin'].join(path.delimiter);

      port = await findFreePort(4680);
      const staleChild = spawn(process.execPath, [fakeAppPath, '--port', String(port)], {
        env: { ...process.env, FAKE_APP_VERSION: '0.18.0', FAKE_APP_HOME: home },
        detached: true,
        stdio: 'ignore',
      });
      staleChild.unref();
      stalePid = staleChild.pid!;
      await waitForServer(`http://127.0.0.1:${port}`, 10_000);
      await fs.writeFile(
        path.join(home, 'ui.json'),
        JSON.stringify({
          pid: stalePid,
          port,
          url: `http://127.0.0.1:${port}`,
          startedAt: '2026-01-01T00:00:00Z',
          version: '0.18.0',
          home,
        }),
        'utf8',
      );
    });

    afterAll(async () => {
      await runPackagedCli(home, ['ui', 'down']).catch(() => undefined);
      await fs.rm(home, { recursive: true, force: true });
      await fs.rm(shimDirA, { recursive: true, force: true });
      await fs.rm(shimDirB, { recursive: true, force: true });
    });

    it('when running diffwiki doctor --json, then conflicting shim paths and stale UI version are reported', async () => {
      // Act
      const res = await runPackagedCli(home, ['doctor', '--json'], { PATH: fakePath });
      const data = JSON.parse(res.stdout) as {
        shims: { conflicts: Array<{ path: string; version?: string }> };
        ui: { status: string };
      };
      await writeScenarioArtifacts('shims-and-stale-ui-doctor', data, res);

      // Assert
      expect(res.ok, res.stderr).toBe(true);
      expect(data.shims.conflicts).toHaveLength(2);
      expect(data.shims.conflicts.map((c) => c.version)).toEqual(['0.20.0', '0.18.0']);
      expect(data.ui.status).toBe('stale-version');
    });

    it('when running a normal command (list), then stdout succeeds and stderr emits one UI drift notice', async () => {
      // Act
      const res = await runPackagedCli(home, ['list'], { PATH: fakePath });

      // Assert
      expect(res.ok, res.stderr).toBe(true);
      expect(res.stderr).toContain('is version 0.18.0');
      expect(res.stderr).toContain('diffwiki update --skip-install');
    });
  });

  describe('given a home with a pending migration', () => {
    let home: string;
    let beforeCfg: string;

    beforeEach(async () => {
      home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-upd-guard-')));
      await fs.mkdir(path.join(home, 'collections', 'notes'), { recursive: true });
      await fs.writeFile(path.join(home, 'collections', 'notes', 'entry.md'), '# Entry\n', 'utf8');
      await fs.writeFile(
        path.join(home, 'registry.json'),
        JSON.stringify({
          version: 1,
          collections: [{ name: 'notes', type: 'global', path: path.join(home, 'collections', 'notes') }],
        }),
        'utf8',
      );
      beforeCfg = JSON.stringify({ version: '0.19.0' }, null, 2);
      await fs.writeFile(path.join(home, 'config.json'), beforeCfg, 'utf8');
    });

    afterEach(async () => {
      await fs.rm(home, { recursive: true, force: true });
    });

    it('when running a normal command, then CLI exits non-zero with LegacyMigrationRequiredError and writes nothing', async () => {
      // Act
      const res = await runPackagedCli(home, ['list'], {
        DIFFWIKI_TEST_MIGRATION_SPEC: 'collections-to-wikis:0.0.0:0.99.0',
      });

      // Assert
      expect(res.ok).toBe(false);
      expect(res.stderr).toContain('LegacyMigrationRequiredError');
      expect(res.stderr).toContain('diffwiki migrate');
      expect(await fs.readFile(path.join(home, 'config.json'), 'utf8')).toBe(beforeCfg);
    });

    it('when running diffwiki migrate --dry-run --json, then planned scripts print and disk stays untouched', async () => {
      // Act
      const res = await runPackagedCli(home, ['migrate', '--dry-run', '--json'], {
        DIFFWIKI_TEST_MIGRATION_SPEC: 'collections-to-wikis:0.0.0:0.99.0',
      });
      const parsed = JSON.parse(res.stdout) as { status: string; steps: Array<{ id: string }> };

      // Assert
      expect(res.ok, res.stderr).toBe(true);
      expect(parsed.status).toBe('planned');
      expect(parsed.steps.map((s) => s.id)).toEqual([
        'first-class-wikis',
        'article-dirs-and-colocated-meta',
        'collections-to-wikis',
      ]);
      expect(await fs.readFile(path.join(home, 'config.json'), 'utf8')).toBe(beforeCfg);
      expect(existsSync(path.join(home, 'migrated'))).toBe(false);
    });

    it('when running diffwiki update --migrate-only --json, then pending scripts apply and config.json version advances', async () => {
      // Act
      const res = await runPackagedCli(home, ['update', '--migrate-only', '--json'], {
        DIFFWIKI_TEST_MIGRATION_SPEC: 'collections-to-wikis:0.0.0:0.99.0',
      });
      const parsed = JSON.parse(res.stdout) as { mode: string; migrations: { status: string; toVersion: string } };
      await writeScenarioArtifacts('migrate-only', { parsed, configAfter: await readConfig(home) }, res);

      // Assert
      expect(res.ok, res.stderr).toBe(true);
      expect(parsed.mode).toBe('migrate-only');
      expect(parsed.migrations.status).toBe('migrated');
      expect((await readConfig(home)).version).toBe('0.99.0');
      expect(existsSync(path.join(home, 'collections', 'notes', 'entry.md'))).toBe(true);
    });
  });

  describe('given a home with a newer config.json version', () => {
    let home: string;

    beforeEach(async () => {
      home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-upd-newer-')));
      await fs.writeFile(path.join(home, 'config.json'), JSON.stringify({ version: '99.0.0' }, null, 2), 'utf8');
    });

    afterEach(async () => {
      await fs.rm(home, { recursive: true, force: true });
    });

    it('when running a normal command, then CLI exits non-zero with HomeVersionTooNewError', async () => {
      // Act
      const res = await runPackagedCli(home, ['list']);

      // Assert
      expect(res.ok).toBe(false);
      expect(res.stderr).toContain('HomeVersionTooNewError');
      expect(res.stderr).toContain('diffwiki update');
    });
  });

  describe('given a 0.26.x home needing migration', () => {
    let home: string;
    let wikiDir: string;

    beforeEach(async () => {
      home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-upd-026-')));
      wikiDir = path.join(home, 'wikis', 'notes', 'repo');
      await fs.mkdir(wikiDir, { recursive: true });
      await fs.writeFile(path.join(wikiDir, 'guide.md'), '---\ntitle: Guide\n---\n# Guide\n', 'utf8');
      await fs.writeFile(
        path.join(home, 'wikis.json'),
        JSON.stringify({
          version: 2,
          wikis: [
            {
              id: `local:${wikiDir}:.`,
              slug: 'notes',
              title: 'Notes',
              source: { kind: 'local' },
              path: wikiDir,
              repoRoot: wikiDir,
              subPath: '.',
              managed: true,
              writable: true,
              createdAt: '2026-01-01T00:00:00.000Z',
            },
          ],
        }),
        'utf8',
      );
      await fs.writeFile(path.join(home, 'config.json'), JSON.stringify({ version: '0.26.2' }, null, 2), 'utf8');
    });

    afterEach(async () => {
      await fs.rm(home, { recursive: true, force: true });
    });

    describe('when running diffwiki update --migrate-only --json', () => {
      it('then it applies article-dirs-and-colocated-meta and subsequent CLI commands pass the startup guard', async () => {
        // Act
        const migRes = await runPackagedCli(home, ['update', '--migrate-only', '--json']);
        const parsed = JSON.parse(migRes.stdout) as {
          mode: string;
          migrations: { status: string; toVersion: string; steps: Array<{ id: string }> };
        };
        const listRes = await runPackagedCli(home, ['list']);

        // Assert
        expect(migRes.ok, migRes.stderr).toBe(true);
        expect(parsed.mode).toBe('migrate-only');
        expect(parsed.migrations.status).toBe('migrated');
        expect(parsed.migrations.toVersion).toBe('0.27.0');
        expect(parsed.migrations.steps.map((s) => s.id)).toEqual(['article-dirs-and-colocated-meta']);
        expect(existsSync(path.join(wikiDir, 'guide', 'index.md'))).toBe(true);
        expect(listRes.ok, listRes.stderr).toBe(true);
        expect(listRes.stdout).toContain('notes');
      });
    });
  });
});
