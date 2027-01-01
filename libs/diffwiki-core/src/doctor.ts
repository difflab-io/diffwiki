/**
 * Local installation diagnostics and health checks.
 *
 * `doctor()` inspects the local diffwiki home directory, home version /
 * pending migrations, wikis registry, local wiki paths, config, bundled
 * templates, and optional runtime diagnostics supplied by callers (search
 * engine health, UI server state, conflicting shims).
 *
 * @module
 */

import fs from 'node:fs/promises';
import { readConfig } from './config';
import { detectHomeVersionStatus, resolveTargetVersion, type HomeVersionStatus } from './migrate';
import { resolveHome, wikisRegistryPath } from './paths';
import { readRegistry } from './registry';
import { inspectTemplateDrift } from './templates';
import type { Diagnostic } from './types';

// types -----------------------------------------------------------------------

export interface DoctorOptions {
  bundledTemplatesDir?: string;
  cliVersion?: string;
  extraDiagnostics?: Diagnostic[];
}

// api -------------------------------------------------------------------------

/** Run all local core diagnostics and return the results. */
export async function doctor(opts: DoctorOptions = {}): Promise<Diagnostic[]> {
  const out: Diagnostic[] = [];
  const home = resolveHome();

  out.push(
    (await exists(home))
      ? { level: 'ok', message: `home directory present: ${home}` }
      : { level: 'warn', message: `home directory missing (created on first write): ${home}` },
  );

  const versionStatus = await detectHomeVersionStatus({
    home,
    targetVersion: resolveTargetVersion(opts.cliVersion),
  });
  appendHomeVersionDiagnostic(out, versionStatus);

  out.push(
    (await exists(wikisRegistryPath()))
      ? { level: 'ok', message: `wikis registry present: ${wikisRegistryPath()}` }
      : { level: 'warn', message: `wikis registry missing: ${wikisRegistryPath()}` },
  );

  if (versionStatus.state === 'current' || versionStatus.state === 'fresh') {
    await appendWikiDiagnostics(out);
  }
  if (opts.bundledTemplatesDir) {
    await appendTemplateDiagnostics(out, opts.bundledTemplatesDir);
  }
  if (opts.extraDiagnostics) {
    out.push(...opts.extraDiagnostics);
  }

  return out;
}

// helpers ---------------------------------------------------------------------

function appendHomeVersionDiagnostic(out: Diagnostic[], versionStatus: HomeVersionStatus): void {
  if (versionStatus.state === 'migration-required') {
    out.push({
      level: 'error',
      message: `home version ${versionStatus.detectedVersion} requires migration to ${versionStatus.targetVersion} (${versionStatus.pendingMigrations.join(', ')}) — run: diffwiki migrate`,
    });
    return;
  }
  if (versionStatus.state === 'too-new') {
    out.push({
      level: 'error',
      message: `home version ${versionStatus.detectedVersion} is newer than this CLI (${versionStatus.targetVersion}) — run: diffwiki update`,
    });
    return;
  }
  const label = versionStatus.detectedVersion ?? `fresh (${versionStatus.targetVersion})`;
  out.push({ level: 'ok', message: `home version current: ${label}` });
}

async function appendWikiDiagnostics(out: Diagnostic[]): Promise<void> {
  const config = await readConfig();
  const registry = await readRegistry();
  for (const w of registry.wikis) {
    const perm = w.writable ? 'writable' : 'read-only';
    const src = w.source.remoteUrl ? `${w.source.kind}:${w.source.remoteUrl}` : w.source.kind;
    const pathOk = await exists(w.path);
    out.push(
      pathOk
        ? { level: 'ok', message: `wiki "${w.slug}" (${perm}, ${src}) -> ${w.path}` }
        : { level: 'error', message: `wiki "${w.slug}" points to missing path: ${w.path}` },
    );
  }

  if (!config.defaultWiki) {
    out.push({ level: 'warn', message: 'no default wiki set' });
    return;
  }
  const found = registry.wikis.some((w) => w.slug === config.defaultWiki);
  out.push(
    found
      ? { level: 'ok', message: `default wiki: ${config.defaultWiki}` }
      : { level: 'error', message: `default wiki "${config.defaultWiki}" is not registered` },
  );
}

async function exists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function appendTemplateDiagnostics(out: Diagnostic[], bundledTemplatesDir: string): Promise<void> {
  const drift = await inspectTemplateDrift(bundledTemplatesDir);
  if (drift.updated.length > 0 || drift.seeded.length > 0) {
    const count = drift.updated.length + drift.seeded.length;
    out.push({
      level: 'warn',
      message: `${count} bundled template(s) can be refreshed (${[...drift.seeded, ...drift.updated].join(', ')}) — run: diffwiki templates refresh`,
    });
  } else {
    const customNote = drift.keptCustom.length > 0 ? ` (${drift.keptCustom.length} custom override(s) kept)` : '';
    out.push({ level: 'ok', message: `templates up to date${customNote}` });
  }
}
