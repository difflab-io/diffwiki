import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { version } from './version';

// types -----------------------------------------------------------------------

/**
 * How the CLI launches the wiki app (`diffwiki-app`). The app is never bundled
 * into the CLI; every `site preview` / `site export` / `ui` spawn resolves the
 * app through this single helper:
 *
 *   1. `DIFFWIKI_APP_CMD`  — an explicit full command (tests; fake scripts).
 *   2. `DIFFWIKI_APP_SPEC` — an explicit npx package spec (tests; a local
 *      tarball/dir, or a registry spec). Forces the npx path.
 *   3. The local workspace app in a checkout (dev: `apps/wiki/bin/…`).
 *   4. A co-installed `diffwiki-app` package resolved via Node module resolution
 *      (`createRequire(import.meta.url).resolve('diffwiki-app/package.json')`).
 *   5. The published app pinned to the CLI's own version via npx
 *      (`diffwiki-app@<version>`). CLI and app ship in lockstep, so a given CLI
 *      always runs the app release it was built with — never a floating `@latest`.
 */
export interface AppLaunch {
  cmd: string;
  args: string[];
  source: 'override' | 'spec' | 'local' | 'installed' | 'npx';
  spec: string;
}

export interface ResolveAppOptions {
  /** Local workspace / package bin to prefer (default `wiki-server.mjs`). */
  localBin?: string;
  /** Override workspace lookup for deterministic tests. */
  workspaceRoot?: string | false;
  /** Override package.json resolution for deterministic tests. */
  resolvePackage?: (specifier: string) => string | undefined;
}

// api -------------------------------------------------------------------------

/** The npx spec the CLI uses for the published app, pinned to its own version. */
export const APP_SPEC = `diffwiki-app@${version}`;

/** Resolve how to launch the wiki app. See `AppLaunch` for the precedence order. */
export function resolveAppLaunch(opts: ResolveAppOptions = {}): AppLaunch {
  const localBin = opts.localBin ?? 'wiki-server.mjs';
  const override = process.env.DIFFWIKI_APP_CMD;
  if (override) {
    const [cmd, ...args] = override.split(' ');
    return { cmd, args, source: 'override', spec: override };
  }
  const spec = process.env.DIFFWIKI_APP_SPEC;
  if (spec) return { cmd: 'npx', args: ['-y', spec], source: 'spec', spec };

  if (opts.workspaceRoot !== false) {
    const local = workspaceAppBin(localBin, opts.workspaceRoot);
    if (local) return { cmd: 'node', args: [local], source: 'local', spec: local };
  }

  const installed = installedAppBin(localBin, opts.resolvePackage);
  if (installed) return { cmd: 'node', args: [installed], source: 'installed', spec: installed };

  return { cmd: 'npx', args: ['-y', APP_SPEC], source: 'npx', spec: APP_SPEC };
}

// helpers ---------------------------------------------------------------------

function workspaceAppBin(localBin: string, workspaceRoot?: string): string | undefined {
  const candidates = workspaceRoot
    ? [path.resolve(workspaceRoot, 'apps/wiki/bin', localBin)]
    : [
        path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/wiki/bin', localBin),
        path.resolve(process.cwd(), 'apps/wiki/bin', localBin),
      ];
  return candidates.find((p) => existsSync(p));
}

function installedAppBin(
  localBin: string,
  resolvePackage: (specifier: string) => string | undefined = defaultResolvePackage,
): string | undefined {
  const pkgJsonPath = resolvePackage('diffwiki-app/package.json');
  if (!pkgJsonPath) return undefined;
  const binPath = path.join(path.dirname(pkgJsonPath), 'bin', localBin);
  return existsSync(binPath) ? binPath : undefined;
}

function defaultResolvePackage(specifier: string): string | undefined {
  try {
    return createRequire(import.meta.url).resolve(specifier);
  } catch {
    return undefined;
  }
}
