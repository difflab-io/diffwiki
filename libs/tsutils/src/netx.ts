/**
 * Node networking helpers: free TCP port discovery and HTTP readiness polling.
 *
 * @module
 */

import http from 'node:http';
import net from 'node:net';

// types -----------------------------------------------------------------------

export interface WaitForHttpOptions {
  timeoutMs?: number;
  intervalMs?: number;
}

// api -------------------------------------------------------------------------

/** Return the first free TCP port on `host` at or after `start`. */
export async function findFreePort(start: number, host = '127.0.0.1', maxOffset = 100): Promise<number> {
  for (let port = start; port < start + maxOffset; port += 1) {
    if (await isPortFree(port, host)) return port;
  }
  throw new Error(`No free port available in ${start}..${start + maxOffset - 1}`);
}

/** Poll `url` until an HTTP response arrives or `timeoutMs` elapses. */
export function waitForHttp(url: string, opts: WaitForHttpOptions = {}): Promise<boolean> {
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const intervalMs = opts.intervalMs ?? 250;
  const deadline = Date.now() + timeoutMs;

  return new Promise((resolve) => {
    const tick = (): void => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve(true);
      });
      req.on('error', () => {
        if (Date.now() > deadline) resolve(false);
        else setTimeout(tick, intervalMs);
      });
    };
    tick();
  });
}

// helpers ---------------------------------------------------------------------

function isPortFree(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, host);
  });
}
