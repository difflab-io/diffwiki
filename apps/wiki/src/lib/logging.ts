/**
 * Isomorphic web-app LogTape configuration built on `@diffwiki/tsutils/logx`.
 *
 * Uses the browser-safe `./logx` subpath so client bundles never import Node
 * built-ins. Guarded by `getConfig()` to stay idempotent across Vite SSR reloads.
 *
 * @module
 */

import { configureConsoleLogging, resolveLogLevel, type LogLevel } from '@diffwiki/tsutils/logx';

// api -------------------------------------------------------------------------

export function configureWebLogging(): void {
  if (configured) return;
  configureConsoleLogging({ root: 'diffwiki', level: resolveWebLogLevel() });
  configured = true;
}

// helpers ---------------------------------------------------------------------

let configured = false;

function resolveWebLogLevel(): LogLevel {
  const serverEnv = typeof process !== 'undefined' ? process.env : undefined;
  if (serverEnv?.DIFFWIKI_LOG) {
    return resolveLogLevel(serverEnv, 'DIFFWIKI_LOG', 'warning');
  }
  const viteLevel = import.meta.env?.VITE_DIFFWIKI_LOG as string | undefined;
  return resolveLogLevel({ VITE_DIFFWIKI_LOG: viteLevel }, 'VITE_DIFFWIKI_LOG', 'warning');
}

configureWebLogging();
