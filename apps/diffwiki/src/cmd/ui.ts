import type { ChildProcess } from 'node:child_process';
import type { Command } from 'commander';
import { resolveCwdWiki } from 'diffwiki-core';
import { withErrors } from '../runtime';
import { childExited, inspectUiServer, isAlive, openBrowser, startUi, stopUi, waitForServer } from '../ui-server';
import { version } from '../version';

// api -------------------------------------------------------------------------

export function registerUiCommands(program: Command): void {
  const ui = program.command('ui').description('Run the local diffwiki app server');

  ui.command('up')
    .description('Start the diffwiki UI')
    .option('-p, --port <port>', 'port to serve on', '4321')
    .action(withErrors((opts: { port: string }) => upAction(opts)));

  ui.command('down')
    .description('Stop the running diffwiki UI')
    .action(withErrors(downAction, { guardHome: false }));

  ui.command('status')
    .description('Show whether the diffwiki UI is running')
    .option('--json', 'output UI status as JSON')
    .action(withErrors((opts: { json?: boolean }) => statusAction(opts), { guardHome: false }));

  ui.command('open')
    .description('Open the diffwiki UI in the browser (starting it if needed)')
    .option('-p, --port <port>', 'port to serve on', '4321')
    .action(withErrors((opts: { port: string }) => openAction(opts)));
}

// helpers ---------------------------------------------------------------------

function exitReason(child: ChildProcess): string {
  if (child.exitCode !== null) return `exit ${child.exitCode}`;
  if (child.signalCode !== null) return `signal ${child.signalCode}`;
  return 'unexpectedly';
}

async function upAction(opts: { port: string }): Promise<void> {
  const inspection = await inspectUiServer();
  if (inspection.status === 'current' && inspection.state) {
    console.log(
      `UI already running at ${inspection.state.url} (pid ${inspection.state.pid}, v${inspection.state.version ?? version})`,
    );
    return;
  }
  if (
    inspection.status === 'stale-version' ||
    inspection.status === 'stale-home' ||
    inspection.status === 'unreachable'
  ) {
    console.log(`Restarting stale UI (${inspection.reasons.join('; ')})…`);
    await stopUi();
  } else if (inspection.status === 'dead-pid') {
    await stopUi();
  }
  const { state, child } = await startUi(Number(opts.port));
  const ok = await waitForServer(state.url);
  const exited = await childExited(child, ok ? 2000 : 0);
  if (exited) {
    await stopUi();
    if (ok) {
      const held = await waitForServer(state.url, 1500);
      if (held) {
        console.error(`Port ${state.port} is already in use by another process — the diffwiki app could not bind.`);
        console.error(`Stop that process, or start the UI on a free port: \`diffwiki ui up --port <port>\`.`);
      } else {
        console.error(
          `The diffwiki app started serving on ${state.url} but exited again (${exitReason(child)}) — check \`diffwiki ui status\`.`,
        );
      }
    } else {
      console.error(
        `The diffwiki app exited (${exitReason(child)}) before it could serve ${state.url} — check \`diffwiki ui status\`.`,
      );
    }
    process.exitCode = 1;
    return;
  }
  if (ok) {
    console.log(`UI started at ${state.url} (pid ${state.pid}, v${state.version ?? version})`);
    return;
  }
  console.log(`Launched (pid ${state.pid}) but ${state.url} did not respond yet — check \`diffwiki ui status\``);
}

async function downAction(): Promise<void> {
  const stopped = await stopUi();
  console.log(stopped ? `Stopped UI (pid ${stopped.pid})` : 'UI is not running.');
}

async function statusAction(opts: { json?: boolean } = {}): Promise<void> {
  const inspection = await inspectUiServer();
  if (opts.json) {
    console.log(JSON.stringify(inspection, null, 2));
    return;
  }
  if (inspection.status === 'current' && inspection.state) {
    const ver = inspection.health?.version ?? inspection.state.version ?? 'unknown';
    console.log(
      `running · ${inspection.state.url} · pid ${inspection.state.pid} · v${ver} · since ${inspection.state.startedAt}`,
    );
  } else if (
    (inspection.status === 'stale-version' ||
      inspection.status === 'stale-home' ||
      inspection.status === 'unreachable') &&
    inspection.state
  ) {
    console.log(
      `stale (${inspection.status}) · ${inspection.state.url} · pid ${inspection.state.pid} · ${inspection.reasons.join('; ')}`,
    );
  } else {
    console.log('stopped');
  }
}

async function openAction(opts: { port: string }): Promise<void> {
  const inspection = await inspectUiServer();
  let state = inspection.state;
  if (inspection.status !== 'current' || !state || !isAlive(state.pid)) {
    if (inspection.status !== 'stopped') {
      await stopUi();
    }
    const started = await startUi(Number(opts.port));
    state = started.state;
    await waitForServer(state.url);
  }
  const wiki = await resolveCwdWiki(process.cwd());
  const target = wiki ? `${state.url}/${encodeURIComponent(wiki.slug)}` : state.url;
  openBrowser(target);
  console.log(`Opening ${target}`);
}
