/**
 * Process extension utilities: subprocess execution and PATH command checks.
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

// api -------------------------------------------------------------------------

const execFileAsync = promisify(execFile);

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
