import { configure, reset, type LogRecord } from '@logtape/logtape';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  defineMigration,
  ensureHome,
  MigrationVerificationError,
  readConfig,
  runMigrations,
  sha256File,
  type MigrationRunResult,
} from '../src';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const outputsDir = path.join(repoRoot, 'e2e/outputs/migrations');

interface CapturedEvent {
  timestamp: string;
  level: string;
  category: string;
  message: string;
  properties: Record<string, unknown>;
}

const capturedEvents: CapturedEvent[] = [];

async function listFilesWithHashes(
  root: string,
  prefix = '',
): Promise<Record<string, { bytes: number; sha256: string }>> {
  const out: Record<string, { bytes: number; sha256: string }> = {};
  let entries;
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      Object.assign(out, await listFilesWithHashes(full, rel));
    } else if (entry.isFile()) {
      out[rel] = await sha256File(full);
    }
  }
  return out;
}

async function writeRetainedArtifacts(snapshot: Record<string, unknown>, prettyLines: string[]): Promise<void> {
  await fs.mkdir(outputsDir, { recursive: true });
  await fs.writeFile(path.join(outputsDir, 'before-after.json'), `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
  await fs.writeFile(
    path.join(outputsDir, 'migration.log.jsonl'),
    `${capturedEvents.map((e) => JSON.stringify(e)).join('\n')}\n`,
    'utf8',
  );
  const prettyTrace = capturedEvents.map(
    (e) => `${e.timestamp} ${e.level.padEnd(5)} [${e.category}] ${e.message} ${JSON.stringify(e.properties)}`,
  );
  await fs.writeFile(
    path.join(outputsDir, 'migration.pretty.log'),
    [...prettyLines, '', '=== Debug Trace ===', ...prettyTrace, ''].join('\n'),
    'utf8',
  );
}

beforeAll(async () => {
  capturedEvents.length = 0;
  await reset();
  await configure({
    sinks: {
      capture: (record: LogRecord) => {
        const message = record.message.map((part) => (typeof part === 'string' ? part : String(part))).join('');
        capturedEvents.push({
          timestamp: new Date(record.timestamp).toISOString(),
          level: record.level.toUpperCase(),
          category: record.category.join('.'),
          message,
          properties: record.properties,
        });
      },
    },
    loggers: [
      { category: ['diffwiki'], lowestLevel: 'debug', sinks: ['capture'] },
      { category: [], lowestLevel: 'fatal', sinks: [] },
    ],
  });
});

afterAll(async () => {
  await reset();
});

describe('given a legacy home and a two-step pipeline mixing a copy-only layout script (0.0.0 -> 0.23.0) and a non-schema housekeeping script (0.22.0 -> 0.24.0)', () => {
  let home: string;
  let beforeTree: Record<string, { bytes: number; sha256: string }>;
  let afterTree: Record<string, { bytes: number; sha256: string }>;
  let runResult: MigrationRunResult;
  const executionOrder: string[] = [];

  beforeAll(async () => {
    // Arrange
    home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-mig-pipeline-')));
    await fs.mkdir(path.join(home, 'collections', 'notes'), { recursive: true });
    await fs.writeFile(
      path.join(home, 'registry.json'),
      JSON.stringify(
        { version: 1, collections: [{ name: 'notes', type: 'global', path: path.join(home, 'collections', 'notes') }] },
        null,
        2,
      ),
      'utf8',
    );
    await fs.writeFile(path.join(home, 'collections', 'notes', 'alpha.md'), '# Alpha\n\nPreserved content.\n', 'utf8');
    await fs.writeFile(
      path.join(home, 'config.json'),
      JSON.stringify({ version: '0.22.0', editor: 'hx' }, null, 2),
      'utf8',
    );
    beforeTree = await listFilesWithHashes(home);

    const housekeeping = defineMigration({
      id: 'cache-housekeeping',
      fromVersion: '0.22.0',
      toVersion: '0.24.0',
      description: 'Write housekeeping marker without changing schema',
      async apply(ctx) {
        executionOrder.push('cache-housekeeping');
        if (ctx.dryRun) return { summary: 'would write housekeeping marker' };
        await ctx.atomicWriteFile(path.join(ctx.home, 'housekeeping.txt'), 'cleaned-v0.24.0\n');
        return { summary: 'wrote housekeeping marker' };
      },
    });

    const layoutCopy = defineMigration({
      id: 'collections-to-wikis',
      fromVersion: '0.0.0',
      toVersion: '0.23.0',
      description: 'Copy legacy collections into wikis/personal with SHA-256 verification',
      async apply(ctx) {
        executionOrder.push('collections-to-wikis');
        const targetDir = path.join(ctx.home, 'wikis', 'personal');
        await ctx.assertTargetFree(targetDir);
        if (ctx.dryRun) return { summary: 'would copy collections into wikis/personal' };
        const copied = await ctx.copyTreeVerified(path.join(ctx.home, 'collections'), targetDir);
        const verified = await ctx.verifyCopies(copied);
        return {
          summary: 'copied legacy collections into wikis/personal',
          copiedFiles: verified.copiedFiles,
          verifiedChecksums: verified.verifiedChecksums,
          legacyPathsRetained: [path.join(ctx.home, 'collections'), path.join(ctx.home, 'registry.json')],
        };
      },
    });

    // Act (pass out of order to prove SemVer sorting)
    runResult = await runMigrations({
      home,
      targetVersion: '0.24.0',
      migrations: [housekeeping, layoutCopy],
    });
    afterTree = await listFilesWithHashes(home);

    await writeRetainedArtifacts(
      {
        scenario: 'two-step-semver-pipeline',
        beforeTree,
        afterTree,
        runResult,
        configAfter: await readConfig(home),
      },
      [
        '=== Migration Pipeline Snapshot (0.22.0 -> 0.24.0) ===',
        `Home: ${home}`,
        `Status: ${runResult.status}`,
        `Execution order: ${executionOrder.join(' -> ')}`,
        `Copied / verified files: ${runResult.copiedFiles} / ${runResult.verifiedChecksums}`,
        `Legacy paths retained: ${runResult.legacyPathsRetained.join(', ')}`,
        `Before files: ${Object.keys(beforeTree).join(', ')}`,
        `After files:  ${Object.keys(afterTree).join(', ')}`,
      ],
    );
  });

  afterAll(async () => {
    await fs.rm(home, { recursive: true, force: true });
  });

  it('then both scripts execute in ascending SemVer order', () => {
    // Assert
    expect(executionOrder).toEqual(['collections-to-wikis', 'cache-housekeeping']);
    expect(runResult.status).toBe('migrated');
  });

  it('then copied files match source byte counts and SHA-256 hashes while legacy files stay byte-for-byte intact', () => {
    // Assert
    expect(afterTree['wikis/personal/notes/alpha.md']).toEqual(beforeTree['collections/notes/alpha.md']);
    expect(afterTree['collections/notes/alpha.md']).toEqual(beforeTree['collections/notes/alpha.md']);
    expect(afterTree['registry.json']).toEqual(beforeTree['registry.json']);
    expect(afterTree['housekeeping.txt']?.bytes).toBeGreaterThan(0);
  });

  it('then config.json records version 0.24.0 and both appliedMigrations IDs', async () => {
    // Assert
    const cfg = await readConfig(home);
    expect(cfg.version).toBe('0.24.0');
    expect(cfg.editor).toBe('hx');
    expect(cfg.appliedMigrations?.map((m) => m.id)).toEqual(['collections-to-wikis', 'cache-housekeeping']);
  });
});

describe('given a failing copy verification mid-pipeline', () => {
  let home: string;
  let beforeSource: { bytes: number; sha256: string };
  let caughtError: unknown;

  beforeAll(async () => {
    // Arrange
    home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-mig-fail-')));
    await fs.mkdir(path.join(home, 'collections', 'notes'), { recursive: true });
    const srcFile = path.join(home, 'collections', 'notes', 'important.md');
    await fs.writeFile(srcFile, '# Important\n\nZero data loss.\n', 'utf8');
    await fs.writeFile(path.join(home, 'config.json'), JSON.stringify({ version: '0.22.0' }, null, 2), 'utf8');
    beforeSource = await sha256File(srcFile);

    const tamperedStep = defineMigration({
      id: 'tampered-copy',
      fromVersion: '0.0.0',
      toVersion: '0.23.0',
      async apply(ctx) {
        const dst = path.join(ctx.home, 'wikis', 'personal', 'important.md');
        const copied = await ctx.copyFileVerified(srcFile, dst);
        await fs.writeFile(dst, 'corrupted-bytes', 'utf8');
        await ctx.verifyCopies([copied]);
      },
    });

    // Act
    try {
      await runMigrations({ home, targetVersion: '0.23.0', migrations: [tamperedStep] });
    } catch (err) {
      caughtError = err;
    }
  });

  afterAll(async () => {
    await fs.rm(home, { recursive: true, force: true });
  });

  it('then runMigrations rejects with MigrationVerificationError', () => {
    // Assert
    expect(caughtError).toBeInstanceOf(MigrationVerificationError);
  });

  it('then config.json stays at the prior version', async () => {
    // Assert
    const cfg = await readConfig(home);
    expect(cfg.version).toBe('0.22.0');
    expect(cfg.appliedMigrations).toBeUndefined();
  });

  it('then legacy source files stay byte-for-byte intact', async () => {
    // Assert
    const afterSource = await sha256File(path.join(home, 'collections', 'notes', 'important.md'));
    expect(afterSource).toEqual(beforeSource);
  });
});

describe('given isolated homes for dry-run and patch-bump checks', () => {
  let home: string;

  beforeEach(async () => {
    home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-mig-iso-')));
    process.env.DIFFWIKI_HOME = home;
  });

  afterEach(async () => {
    delete process.env.DIFFWIKI_HOME;
    await fs.rm(home, { recursive: true, force: true });
  });

  it('when running runMigrations with dryRun true, then apply receives dryRun true and disk stays untouched', async () => {
    // Arrange
    await fs.writeFile(path.join(home, 'config.json'), JSON.stringify({ version: '0.22.0' }, null, 2), 'utf8');
    let sawDryRun = false;
    const step = defineMigration({
      id: 'dry-run-step',
      fromVersion: '0.22.0',
      toVersion: '0.23.0',
      async apply(ctx) {
        sawDryRun = ctx.dryRun;
        return { summary: 'planned work' };
      },
    });

    // Act
    const result = await runMigrations({ home, dryRun: true, targetVersion: '0.23.0', migrations: [step] });

    // Assert
    expect(sawDryRun).toBe(true);
    expect(result.status).toBe('planned');
    expect(result.steps.map((s) => s.id)).toEqual(['dry-run-step']);
    expect((await readConfig(home)).version).toBe('0.22.0');
  });

  it('when upgrading across a patch release with zero matching scripts (0.22.0 -> 0.22.1), then ensureHome advances config.json version without error', async () => {
    // Arrange
    await fs.writeFile(path.join(home, 'config.json'), JSON.stringify({ version: '0.22.0' }, null, 2), 'utf8');

    // Act
    await ensureHome({ cliVersion: '0.22.1' });

    // Assert
    expect((await readConfig(home)).version).toBe('0.22.1');
  });
});
