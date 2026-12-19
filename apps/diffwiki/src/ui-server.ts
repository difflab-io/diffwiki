import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import { platform } from 'node:os';
import path from 'node:path';
import { atomicWriteFile, getLogger, resolveHome, type HomeVersionStatus } from 'diffwiki-core';
import { resolveAppLaunch, type AppLaunch } from './app';
import { version as cliVersion } from './version';

// types -----------------------------------------------------------------------

export interface UiState {
  pid: number;
  port: number;
  url: string;
  startedAt: string;
  version?: string;
  home?: string;
  launchSource?: AppLaunch['source'];
}

/** A running UI: the persisted state plus the actual spawned child. */
export interface StartedUi {
  state: UiState;
  child: ChildProcess;
}

export interface UiHealthProbe {
  ok: boolean;
  version?: string;
  home?: string;
  status?: HomeVersionStatus;
}

interface ProbeOutcome {
  reachable: boolean;
  health?: UiHealthProbe;
}

export type UiServerStatus = 'stopped' | 'current' | 'stale-version' | 'stale-home' | 'dead-pid' | 'unreachable';

export interface UiInspection {
  status: UiServerStatus;
  state?: UiState;
  health?: UiHealthProbe;
  reasons: string[];
}

export interface ReconcileUiOptions {
  expectedVersion?: string;
  expectedHome?: string;
  restart?: boolean;
  dryRun?: boolean;
}

export interface UiReconcileResult {
  action: 'none' | 'cleared-dead' | 'kept' | 'stopped' | 'restarted' | 'would-stop' | 'would-restart';
  inspection: UiInspection;
  state?: UiState;
  health?: UiHealthProbe;
  error?: string;
}

// api -------------------------------------------------------------------------

const DEFAULT_PORT = 4321;
const log = getLogger('ui-server');

export async function readState(): Promise<UiState | undefined> {
  try {
    return JSON.parse(await fs.readFile(statePath(), 'utf8')) as UiState;
  } catch {
    return undefined;
  }
}

/** True if a process with `pid` is alive. */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The platform command used to open a URL in the default browser. */
export function openCommand(): { cmd: string; args: (url: string) => string[] } {
  switch (platform()) {
    case 'darwin':
      return { cmd: 'open', args: (u) => [u] };
    case 'win32':
      return { cmd: 'cmd', args: (u) => ['/c', 'start', '', u] };
    default:
      return { cmd: 'xdg-open', args: (u) => [u] };
  }
}

export function openBrowser(url: string): void {
  const { cmd, args } = openCommand();
  spawn(cmd, args(url), { stdio: 'ignore', detached: true }).unref();
}

/** Poll the URL until it responds or the timeout elapses. */
export function waitForServer(url: string, timeoutMs = 30000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const tick = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve(true);
      });
      req.on('error', () => {
        if (Date.now() > deadline) resolve(false);
        else setTimeout(tick, 250);
      });
    };
    tick();
  });
}

/** Probe `GET /api/health` on a running UI server to verify live version and home. */
export async function probeUiHealth(url: string, timeoutMs = 2000): Promise<UiHealthProbe | undefined> {
  return (await probeUiEndpoint(url, timeoutMs)).health;
}

/**
 * Resolve `true` once the child has exited. With `timeoutMs > 0`, resolve
 * `false` instead if it is still running after the timeout.
 */
export function childExited(child: ChildProcess, timeoutMs = 0): Promise<boolean> {
  if (timeoutMs === 0) return Promise.resolve(child.exitCode !== null || child.signalCode !== null);
  return new Promise((resolve) => {
    const onExit = (): void => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      child.off('exit', onExit);
      resolve(false);
    }, timeoutMs);
    child.once('exit', onExit);
    if (child.exitCode !== null || child.signalCode !== null) onExit();
  });
}

/**
 * Inspect `ui.json`, PID liveness, and live `/api/health` against expected CLI
 * version and `DIFFWIKI_HOME`. Missing version/home in legacy `ui.json` files
 * is treated as stale so pre-DIFF-304 servers get reconciled cleanly.
 */
export async function inspectUiServer(
  expectedVersion = cliVersion,
  expectedHome = resolveHome(),
): Promise<UiInspection> {
  const state = await readState();
  if (!state) return { status: 'stopped', reasons: [] };

  if (!isAlive(state.pid)) {
    return {
      status: 'dead-pid',
      state,
      reasons: [`ui.json references dead pid ${state.pid}`],
    };
  }

  const { reachable, health } = await probeUiEndpoint(state.url);
  if (!reachable) {
    return {
      status: 'unreachable',
      state,
      reasons: [`UI pid ${state.pid} is alive but ${state.url} did not respond`],
    };
  }

  const reasons = await collectUiMismatchReasons(state, health, expectedVersion, expectedHome);
  if (reasons.length === 0) {
    return { status: 'current', state, health, reasons: [] };
  }

  const status: UiServerStatus = reasons.some((r) => r.includes('home')) ? 'stale-home' : 'stale-version';
  return { status, state, health, reasons };
}

/**
 * Lightweight local-only drift check (no HTTP call) for CLI startup notices.
 * Returns a single warning sentence when a live UI server mismatches version or home.
 */
export async function detectUiDriftLocal(
  expectedVersion = cliVersion,
  expectedHome = resolveHome(),
): Promise<string | undefined> {
  const state = await readState();
  if (!state || !isAlive(state.pid)) return undefined;
  if (!state.version || state.version !== expectedVersion) {
    const found = state.version ?? 'unknown';
    return `running UI at ${state.url} (pid ${state.pid}) is version ${found} vs CLI ${expectedVersion} — run \`diffwiki update --skip-install\` or \`diffwiki ui up\``;
  }
  if (!state.home) {
    return `running UI at ${state.url} (pid ${state.pid}) has no recorded DIFFWIKI_HOME — run \`diffwiki update --skip-install\``;
  }
  const [normState, normExpected] = await Promise.all([normalizePath(state.home), normalizePath(expectedHome)]);
  if (normState !== normExpected) {
    return `running UI at ${state.url} (pid ${state.pid}) serves ${normState} instead of ${normExpected} — run \`diffwiki update --skip-install\``;
  }
  return undefined;
}

/**
 * Spawn the UI via `resolveAppLaunch()` in a detached process group so `down`
 * can stop it and its children. Records CLI version, home, and launchSource in `ui.json`.
 */
export async function startUi(port = DEFAULT_PORT): Promise<StartedUi> {
  const launch = resolveAppLaunch();
  const home = resolveHome();
  const child = spawn(launch.cmd, [...launch.args, '--port', String(port)], {
    env: { ...process.env, DIFFWIKI_HOME: home, PORT: String(port), HOST: '127.0.0.1' },
    detached: true,
    stdio: 'ignore',
  });
  if (child.pid === undefined) {
    throw new Error('failed to spawn diffwiki-app');
  }
  const pid = child.pid;
  child.on('close', () => {
    void clearStateIfPidMatches(pid);
  });
  child.unref();
  const state: UiState = {
    pid,
    port,
    url: `http://127.0.0.1:${port}`,
    startedAt: new Date().toISOString(),
    version: cliVersion,
    home,
    launchSource: launch.source,
  };
  await writeState(state);
  log.debug('started ui server', { pid, port, version: cliVersion, home, launchSource: launch.source });
  return { state, child };
}

/** Stop the running UI (kills the detached process group and waits briefly for exit). */
export async function stopUi(): Promise<UiState | undefined> {
  const state = await readState();
  if (!state) return undefined;
  if (state.pid !== process.pid) {
    sendSignalToGroup(state.pid, 'SIGTERM');
    const exited = await waitForPidExit(state.pid, 2000);
    if (!exited) {
      sendSignalToGroup(state.pid, 'SIGKILL');
      await waitForPidExit(state.pid, 1000);
    }
  }
  await clearState();
  log.debug('stopped ui server', { pid: state.pid, port: state.port });
  return state;
}

/** Reconcile a stale or dead UI server (stopping and optionally restarting on the same port). */
export async function reconcileUiServer(opts: ReconcileUiOptions = {}): Promise<UiReconcileResult> {
  const expectedVersion = opts.expectedVersion ?? cliVersion;
  const expectedHome = opts.expectedHome ?? resolveHome();
  const restart = opts.restart ?? true;
  const dryRun = Boolean(opts.dryRun);

  const inspection = await inspectUiServer(expectedVersion, expectedHome);
  log.debug('inspected ui server', { status: inspection.status, reasons: inspection.reasons, dryRun, restart });

  if (inspection.status === 'stopped') {
    return { action: 'none', inspection };
  }
  if (inspection.status === 'current') {
    return { action: 'kept', inspection, state: inspection.state, health: inspection.health };
  }
  if (inspection.status === 'dead-pid') {
    if (!dryRun) await clearState();
    return { action: 'cleared-dead', inspection };
  }

  if (dryRun) {
    return { action: restart ? 'would-restart' : 'would-stop', inspection, state: inspection.state };
  }

  const port = inspection.state?.port ?? DEFAULT_PORT;
  await stopUi();
  if (!restart) {
    return { action: 'stopped', inspection };
  }

  return restartAndVerifyUi(port, expectedVersion, expectedHome, inspection);
}

// helpers ---------------------------------------------------------------------

async function collectUiMismatchReasons(
  state: UiState,
  health: UiHealthProbe | undefined,
  expectedVersion: string,
  expectedHome: string,
): Promise<string[]> {
  const reasons: string[] = [];
  const normalizedExpectedHome = await normalizePath(expectedHome);
  const observedVersion = health?.version ?? state.version;
  const observedHome = health?.home ?? state.home;

  if (!observedVersion) {
    reasons.push(`running UI at ${state.url} does not report a version (expected ${expectedVersion})`);
  } else if (observedVersion !== expectedVersion) {
    reasons.push(`running UI version ${observedVersion} differs from CLI ${expectedVersion}`);
  }

  if (!observedHome) {
    reasons.push(`running UI at ${state.url} does not report DIFFWIKI_HOME (expected ${normalizedExpectedHome})`);
  } else {
    const normalizedObservedHome = await normalizePath(observedHome);
    if (normalizedObservedHome !== normalizedExpectedHome) {
      reasons.push(`running UI home ${normalizedObservedHome} differs from active home ${normalizedExpectedHome}`);
    }
  }

  return reasons;
}

async function restartAndVerifyUi(
  port: number,
  expectedVersion: string,
  expectedHome: string,
  inspection: UiInspection,
): Promise<UiReconcileResult> {
  const started = await startUi(port);
  const ready = await waitForServer(started.state.url, 30000);
  if (!ready || (await childExited(started.child, 500))) {
    await stopUi();
    return {
      action: 'stopped',
      inspection,
      error: `failed to restart diffwiki-app on port ${port}`,
    };
  }
  const health = await probeUiHealth(started.state.url, 3000);
  const mismatch = await findHealthMismatch(health, expectedVersion, expectedHome);
  if (mismatch) {
    await stopUi();
    return {
      action: 'stopped',
      inspection,
      health,
      error: `restarted UI health check mismatch on port ${port}: ${mismatch}`,
    };
  }
  return {
    action: 'restarted',
    inspection,
    state: started.state,
    health,
  };
}

async function findHealthMismatch(
  health: UiHealthProbe | undefined,
  expectedVersion: string,
  expectedHome: string,
): Promise<string | undefined> {
  if (!health) return undefined;
  const mismatches: string[] = [];
  if (health.version && health.version !== expectedVersion) {
    mismatches.push(`version ${health.version} !== expected ${expectedVersion}`);
  }
  if (health.home) {
    const [normHealthHome, normExpectedHome] = await Promise.all([
      normalizePath(health.home),
      normalizePath(expectedHome),
    ]);
    if (normHealthHome !== normExpectedHome) {
      mismatches.push(`home ${normHealthHome} !== expected ${normExpectedHome}`);
    }
  }
  return mismatches.length > 0 ? mismatches.join('; ') : undefined;
}

function probeUiEndpoint(url: string, timeoutMs = 2000): Promise<ProbeOutcome> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: ProbeOutcome) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const healthUrl = `${url.replace(/\/+$/, '')}/api/health`;
    const req = http.get(healthUrl, { timeout: timeoutMs }, (res) => {
      if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        finish({ reachable: true });
        return;
      }
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as UiHealthProbe;
          if (typeof parsed === 'object' && parsed !== null && 'ok' in parsed) {
            finish({ reachable: true, health: parsed });
          } else {
            finish({ reachable: true });
          }
        } catch {
          finish({ reachable: true });
        }
      });
    });
    req.on('timeout', () => {
      req.destroy();
      finish({ reachable: false });
    });
    req.on('error', () => finish({ reachable: false }));
  });
}

function statePath(): string {
  return path.join(resolveHome(), 'ui.json');
}

async function writeState(state: UiState): Promise<void> {
  await atomicWriteFile(statePath(), `${JSON.stringify(state, null, 2)}\n`);
}

async function clearState(): Promise<void> {
  await fs.rm(statePath(), { force: true });
}

async function clearStateIfPidMatches(pid: number): Promise<void> {
  const current = await readState();
  if (current?.pid === pid) {
    await clearState();
  }
}

function sendSignalToGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    if (platform() === 'win32') process.kill(pid, signal);
    else process.kill(-pid, signal);
  } catch {
    try {
      process.kill(pid, signal);
    } catch {
      /* already gone */
    }
  }
}

async function waitForPidExit(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isAlive(pid)) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return !isAlive(pid);
}

async function normalizePath(p: string): Promise<string> {
  try {
    return await fs.realpath(p);
  } catch {
    return path.resolve(p);
  }
}
