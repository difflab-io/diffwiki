/**
 * Cooperative qmd warm-daemon lifecycle (ensure up, never stop or own).
 *
 * @module
 */

import type { EnsureDaemonOptions, FetchFn, SpawnFn } from './types';

// api -------------------------------------------------------------------------

export const DEFAULT_MCP_HOST = 'localhost';
export const DEFAULT_MCP_PORT = 8191;

export function mcpHost(env: NodeJS.ProcessEnv): string {
  const raw = env.DIFFWIKI_QMD_MCP_HOST;
  return raw && raw.length > 0 ? raw : DEFAULT_MCP_HOST;
}

export function mcpPort(env: NodeJS.ProcessEnv): number {
  const raw = env.DIFFWIKI_QMD_MCP_PORT;
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_MCP_PORT;
}

export function mcpBaseUrl(env: NodeJS.ProcessEnv): string {
  return `http://${mcpHost(env)}:${mcpPort(env)}`;
}

export async function probeHealth(baseUrl: string, fetchFn: FetchFn, timeoutMs: number): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(`${baseUrl}/health`, { method: 'GET', signal: controller.signal });
    if (!res.ok) return false;
    const body = (await res.json()) as { status?: unknown };
    return body != null && body.status === 'ok';
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function ensureDaemon(env: NodeJS.ProcessEnv, opts: EnsureDaemonOptions = {}): Promise<string | null> {
  const fetchFn = opts.fetchFn ?? (globalThis.fetch as unknown as FetchFn);
  const maxPolls = opts.maxPolls ?? 30;
  const pollIntervalMs = opts.pollIntervalMs ?? 500;
  const probeTimeoutMs = opts.probeTimeoutMs ?? 1000;
  const sleep = opts.sleep ?? defaultSleep;
  const qmdCommand = opts.qmdCommand && opts.qmdCommand.length > 0 ? opts.qmdCommand : ['qmd'];
  const baseUrl = mcpBaseUrl(env);

  if (await probeHealth(baseUrl, fetchFn, probeTimeoutMs)) return baseUrl;

  const spawnFn = opts.spawnFn;
  if (!spawnFn) {
    const { spawn } = await import('node:child_process');
    return startAndPoll(baseUrl, env, (command, args, options) => spawn(command, args as string[], options), fetchFn, {
      maxPolls,
      pollIntervalMs,
      probeTimeoutMs,
      sleep,
      qmdCommand,
    });
  }

  return startAndPoll(baseUrl, env, spawnFn, fetchFn, { maxPolls, pollIntervalMs, probeTimeoutMs, sleep, qmdCommand });
}

// helpers ---------------------------------------------------------------------

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function startAndPoll(
  baseUrl: string,
  env: NodeJS.ProcessEnv,
  spawnFn: SpawnFn,
  fetchFn: FetchFn,
  timing: {
    maxPolls: number;
    pollIntervalMs: number;
    probeTimeoutMs: number;
    sleep: (ms: number) => Promise<void>;
    qmdCommand: readonly string[];
  },
): Promise<string | null> {
  try {
    const [file, ...prefix] = timing.qmdCommand;
    const child = spawnFn(
      file,
      [
        ...prefix,
        'mcp',
        '--http',
        '--daemon',
        '--index',
        'diffwiki',
        '--host',
        mcpHost(env),
        '--port',
        String(mcpPort(env)),
      ],
      { env, detached: true, stdio: 'ignore' },
    );
    child.unref();
  } catch {
    return null;
  }

  for (let i = 0; i < timing.maxPolls; i++) {
    await timing.sleep(timing.pollIntervalMs);
    if (await probeHealth(baseUrl, fetchFn, timing.probeTimeoutMs)) return baseUrl;
  }
  return null;
}
