import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { seedProjectHome } from 'diffwiki-core';
import { resolveAppLaunch } from './app';
import { openBrowser, waitForServer } from './ui-server';

// types -----------------------------------------------------------------------

export interface PreviewOptions {
  cwd: string;
  port: number;
}

// api -------------------------------------------------------------------------

/** First free TCP port on `host` at or after `start`. */
export async function findFreePort(start: number, host = '127.0.0.1'): Promise<number> {
  const isFree = (port: number): Promise<boolean> =>
    new Promise((resolve) => {
      const srv = net.createServer();
      srv.once('error', () => resolve(false));
      srv.once('listening', () => srv.close(() => resolve(true)));
      srv.listen(port, host);
    });
  for (let port = start; port < start + 100; port += 1) {
    if (await isFree(port)) return port;
  }
  throw new Error(`No free port available in ${start}..${start + 99}`);
}

/** Preview the site described by the repo's single-path `diffwiki.yaml` (or `docs/`). */
export async function runPreview(opts: PreviewOptions): Promise<void> {
  const root = path.resolve(opts.cwd);
  const { home, wiki } = await seedProjectHome(root);

  const { cmd, args } = resolveAppLaunch();
  const port = await findFreePort(opts.port);
  const url = `http://127.0.0.1:${port}`;
  console.log(`Previewing wiki "${wiki.slug}" from ${root}`);
  if (port !== opts.port) console.log(`Port ${opts.port} is in use — using ${port} instead.`);
  console.log(`Starting UI at ${url} …  (Ctrl-C to stop)`);

  const child = spawn(cmd, [...args, '--port', String(port)], {
    env: {
      ...process.env,
      DIFFWIKI_HOME: home,
      DIFFWIKI_PROJECT_DIR: root,
      PORT: String(port),
      HOST: '127.0.0.1',
    },
    stdio: 'inherit',
    detached: true,
  });

  const signalTree = (sig: NodeJS.Signals): void => {
    if (child.pid === undefined) return;
    try {
      process.kill(-child.pid, sig);
    } catch {
      try {
        child.kill(sig);
      } catch {
        /* already gone */
      }
    }
  };
  let forcing = false;
  const stop = (): void => {
    if (forcing) return signalTree('SIGKILL');
    forcing = true;
    signalTree('SIGTERM');
    setTimeout(() => signalTree('SIGKILL'), 1000).unref();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  const ready = await waitForServer(url);
  if (ready) openBrowser(url);

  await new Promise<void>((resolve) => {
    const finish = () => {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      void fs.rm(home, { recursive: true, force: true });
      resolve();
    };
    child.on('close', finish);
    child.on('error', (err) => {
      console.error(`Failed to start preview: ${err.message}`);
      finish();
    });
  });
}
