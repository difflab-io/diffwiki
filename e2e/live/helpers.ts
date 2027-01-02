import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

// types -----------------------------------------------------------------------

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface LiveRunContext {
  repo: string;
  remoteUrl: string;
  runId: string;
  workDir: string;
  homeDir: string;
  outputsDir: string;
  createdBranches: Set<string>;
  createdPrNumbers: Set<number>;
}

// api -------------------------------------------------------------------------

const execFileAsync = promisify(execFile);
const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(THIS_DIR, '../..');
export const BIN = path.join(REPO_ROOT, 'apps/diffwiki/dist/bin.js');
export const DEFAULT_LIVE_REPO = 'difflab-io/diffwiki-e2e';
export const LIVE_OUTPUTS_DIR = path.join(REPO_ROOT, 'e2e/outputs/live');

export function resolveLiveRepo(): string {
  return process.env.DIFFWIKI_E2E_REPO?.trim() || DEFAULT_LIVE_REPO;
}

export async function runCmd(
  command: string,
  args: string[],
  opts?: { cwd?: string; env?: NodeJS.ProcessEnv },
): Promise<ExecResult> {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, {
      cwd: opts?.cwd,
      env: opts?.env ? { ...process.env, ...opts.env } : process.env,
      maxBuffer: 20 * 1024 * 1024,
    });
    return { code: 0, stdout, stderr };
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return {
      code: typeof e.code === 'number' ? e.code : 1,
      stdout: e.stdout ?? '',
      stderr: e.stderr ?? String(err),
    };
  }
}

export async function runCmdChecked(
  command: string,
  args: string[],
  opts?: { cwd?: string; env?: NodeJS.ProcessEnv },
): Promise<ExecResult> {
  const res = await runCmd(command, args, opts);
  if (res.code !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed (${res.code}): ${(res.stderr || res.stdout).trim()}`);
  }
  return res;
}

export async function runCli(args: string[], homeDir: string, cwd?: string): Promise<ExecResult> {
  return runCmd(process.execPath, [BIN, ...args], {
    cwd,
    env: { DIFFWIKI_HOME: homeDir },
  });
}

export async function createLiveRunContext(prefix = 'run'): Promise<LiveRunContext> {
  const repo = resolveLiveRepo();
  const stamp = new Date()
    .toISOString()
    .replace(/[-:T.Z]/g, '')
    .slice(0, 14);
  const rand = crypto.randomBytes(3).toString('hex');
  const runId = `${prefix}-${stamp}-${rand}`;
  const workDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), `dw-live-${runId}-`)));
  const homeDir = path.join(workDir, 'home');
  await fs.mkdir(homeDir, { recursive: true });
  await fs.mkdir(LIVE_OUTPUTS_DIR, { recursive: true });
  return {
    repo,
    remoteUrl: `https://github.com/${repo}.git`,
    runId,
    workDir,
    homeDir,
    outputsDir: LIVE_OUTPUTS_DIR,
    createdBranches: new Set<string>(),
    createdPrNumbers: new Set<number>(),
  };
}

export async function writeLiveArtifact(name: string, content: string): Promise<string> {
  await fs.mkdir(LIVE_OUTPUTS_DIR, { recursive: true });
  const file = path.join(LIVE_OUTPUTS_DIR, name);
  await fs.writeFile(file, content, 'utf8');
  return file;
}

export async function cleanupLiveRunContext(ctx: LiveRunContext): Promise<void> {
  for (const prNumber of ctx.createdPrNumbers) {
    await runCmd('gh', ['pr', 'close', String(prNumber), '--repo', ctx.repo, '--delete-branch']);
  }
  for (const branch of ctx.createdBranches) {
    await runCmd('gh', ['api', '-X', 'DELETE', `repos/${ctx.repo}/git/refs/heads/${encodeGitRef(branch)}`]);
  }
  await fs.rm(ctx.workDir, { recursive: true, force: true });
}

// helpers ---------------------------------------------------------------------

function encodeGitRef(branch: string): string {
  return branch
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}
