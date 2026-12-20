import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listWikis, resolveEditorCommand, resolveEditTarget, type DiagnosticLevel } from 'diffwiki-core';

// api -------------------------------------------------------------------------

export const icon = (level: DiagnosticLevel): string => (level === 'ok' ? '✓' : level === 'warn' ? '!' : '✖');

/**
 * The authoring templates bundled with the CLI.
 * Resolves `../templates` when bundled in `dist/bin.js` and `../../templates`
 * when imported directly from `src/cmd/` during source-level tests.
 */
export function bundledTemplatesDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const distCandidate = path.resolve(here, '..', 'templates');
  if (existsSync(distCandidate)) return distCandidate;
  return path.resolve(here, '..', '..', 'templates');
}

export const parseNames = (csv: string): string[] =>
  csv
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

export async function warnUnknownWikis(slugs: string[]): Promise<void> {
  const known = new Set((await listWikis()).map((w) => w.slug));
  const unknown = slugs.filter((s) => !known.has(s));
  if (unknown.length > 0) {
    console.error(`! not in your wikis: ${unknown.join(', ')} (see: diffwiki list)`);
  }
}

export async function editAction(target: string | undefined, editorFlag?: string): Promise<void> {
  const argv = await resolveEditorCommand(editorFlag);
  if (!argv) {
    console.error(
      'No editor set. Configure one: diffwiki config set editor "<cmd>" — or set $EDITOR, or pass --editor.',
    );
    process.exitCode = 1;
    return;
  }
  const { path: dest, kind } = await resolveEditTarget(target, process.cwd());
  const [cmd, ...args] = argv;
  console.log(`Opening ${kind} ${dest} with ${argv.join(' ')}`);
  const code = await new Promise<number>((resolve) => {
    const child = spawn(cmd, [...args, dest], { stdio: 'inherit' });
    child.on('error', (err) => {
      console.error(`Could not launch editor "${cmd}": ${err.message}`);
      resolve(127);
    });
    child.on('exit', (c) => resolve(c ?? 0));
  });
  if (code !== 0) process.exitCode = code;
}
