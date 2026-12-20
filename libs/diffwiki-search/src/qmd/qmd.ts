/**
 * qmd CLI resolution and process execution with relocated XDG directories.
 *
 * @module
 */

import { join } from 'node:path';
import { hasCommand, runCommand } from '@diffwiki/tsutils/server/processx';
import type { RunQmdOptions } from './types';

// api -------------------------------------------------------------------------

export const INDEX = 'diffwiki';
export const QMD_INSTALL_HINT = 'install qmd via: mise use -g npm:@tobilu/qmd or npm i -g @tobilu/qmd';

/** Resolve the `qmd` binary on PATH. Cached per process. */
export async function resolveQmd(): Promise<string[] | null> {
  if (cachedQmd === undefined) {
    cachedQmd = (await hasCommand('qmd')) ? ['qmd'] : null;
  }
  return cachedQmd;
}

/** Clear cached qmd resolution (for tests). */
export function resetQmdResolution(): void {
  cachedQmd = undefined;
}

/** True when `qmd` is available on PATH. */
export async function qmdOnPath(): Promise<boolean> {
  return (await resolveQmd()) != null;
}

/** Relocate qmd's XDG cache/config directories under `<home>/qmd`. */
export function qmdEnv(home: string): NodeJS.ProcessEnv {
  const base = join(home, 'qmd');
  return { ...process.env, XDG_CACHE_HOME: base, XDG_CONFIG_HOME: base };
}

export function modelsDir(home: string): string {
  return join(home, 'qmd', 'qmd', 'models');
}

export function qmdIndexPath(home: string): string {
  return join(home, 'qmd', 'qmd', `${INDEX}.sqlite`);
}

export async function runQmd(args: readonly string[], opts?: RunQmdOptions): Promise<string> {
  const [file, full] = await qmdArgv(args);
  const { stdout } = await runCommand(file, full, { env: opts?.env, timeoutMs: opts?.timeoutMs });
  return stdout.trim();
}

export async function runQmdJson<T>(args: readonly string[], opts?: RunQmdOptions): Promise<T> {
  const raw = await runQmd(args, opts);
  return JSON.parse(raw) as T;
}

// helpers ---------------------------------------------------------------------

let cachedQmd: string[] | null | undefined;

async function qmdArgv(args: readonly string[]): Promise<[string, string[]]> {
  const cmd = await resolveQmd();
  if (!cmd) {
    throw new Error(`qmd not found (${QMD_INSTALL_HINT})`);
  }
  return [cmd[0], [...cmd.slice(1), ...args]];
}
