/**
 * Process extension utilities: subprocess execution, injectable command runners,
 * and PATH command checks.
 *
 * @module
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

// types -----------------------------------------------------------------------

export interface RunCommandOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  maxBuffer?: number;
}

export interface CommandResult {
  stdout: string;
  stderr: string;
}

export interface CommandOutput {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type CommandRunner = (
  cmd: string,
  args: string[],
  opts?: { cwd?: string; env?: NodeJS.ProcessEnv },
) => Promise<CommandOutput>;

// api -------------------------------------------------------------------------

const execFileAsync = promisify(execFile);

/**
 * Non-throwing shell-free command runner capturing `{ exitCode, stdout, stderr }`
 * with `GIT_TERMINAL_PROMPT=0` so automated callers never hang on interactive prompts.
 */
export const defaultCommandRunner: CommandRunner = (cmd, args, opts) =>
  new Promise((resolve) => {
    execFile(
      cmd,
      args,
      {
        cwd: opts?.cwd,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...opts?.env },
        maxBuffer: 16 * 1024 * 1024,
      },
      (err, stdout, stderr) => {
        if (!err) {
          resolve({ exitCode: 0, stdout: String(stdout), stderr: String(stderr) });
          return;
        }
        const errno = err as NodeJS.ErrnoException & { code?: number | string };
        const exitCode = typeof errno.code === 'number' ? errno.code : errno.code === 'ENOENT' ? 127 : 1;
        resolve({
          exitCode,
          stdout: String(stdout ?? ''),
          stderr: String(stderr || err.message),
        });
      },
    );
  });

/** Execute a command without invoking a shell and return captured stdout/stderr. */
export async function runCommand(
  cmd: string,
  args: readonly string[],
  opts: RunCommandOptions = {},
): Promise<CommandResult> {
  const { stdout, stderr } = await execFileAsync(cmd, [...args], {
    cwd: opts.cwd,
    env: opts.env ?? process.env,
    timeout: opts.timeoutMs ?? 120_000,
    maxBuffer: opts.maxBuffer ?? 10 * 1024 * 1024,
  });
  return { stdout, stderr };
}

/** Return true if `cmd` resolves on PATH (`which` on POSIX, `where` on Windows). */
export async function hasCommand(cmd: string, timeoutMs = 3000): Promise<boolean> {
  const checker = process.platform === 'win32' ? 'where' : 'which';
  try {
    await execFileAsync(checker, [cmd], { timeout: timeoutMs });
    return true;
  } catch {
    return false;
  }
}

/** Split a simple whitespace-delimited command string into argv tokens. */
export function splitCommand(raw: string): string[] {
  return raw.trim().split(/\s+/).filter(Boolean);
}
