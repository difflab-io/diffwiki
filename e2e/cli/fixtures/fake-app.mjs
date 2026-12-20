#!/usr/bin/env node
// A fake diffwiki-app for e2e tests. Binds the requested port, serves
// /api/health with configurable version/home (or 404 when FAKE_APP_NO_HEALTH=1),
// and exits non-zero on EADDRINUSE just like the real app.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const i = process.argv.indexOf('--port');
const port = i !== -1 && process.argv[i + 1] ? Number(process.argv[i + 1]) : 4321;

function defaultVersion() {
  try {
    const pkgPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/diffwiki/package.json');
    return JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version;
  } catch {
    return '0.0.0';
  }
}

const appVersion = process.env.FAKE_APP_VERSION || defaultVersion();
const appHome = process.env.FAKE_APP_HOME || process.env.DIFFWIKI_HOME || '';
const disableHealth = process.env.FAKE_APP_NO_HEALTH === '1';
const logFile = process.env.FAKE_APP_LOG_FILE;

function logEvent(event, extra = {}) {
  if (!logFile) return;
  const line = JSON.stringify({
    timestamp: new Date().toISOString(),
    level: 'DEBUG',
    category: 'diffwiki.fake-app',
    message: event,
    properties: { pid: process.pid, port, version: appVersion, home: appHome, ...extra },
  });
  fs.appendFileSync(logFile, `${line}\n`, 'utf8');
}

const server = http.createServer((req, res) => {
  logEvent('http request', { method: req.method, url: req.url });
  if (req.url === '/api/health') {
    if (disableHealth) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        ok: true,
        version: appVersion,
        home: appHome,
        status: {
          state: 'current',
          detectedVersion: appVersion,
          targetVersion: appVersion,
          pendingMigrations: [],
          legacySignals: [],
        },
      }),
    );
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(`<title>fake diffwiki-app ${appVersion}</title>`);
});

server.on('error', (err) => {
  logEvent('server error', { code: err.code });
  process.exit(err.code === 'EADDRINUSE' ? 3 : 1);
});

server.listen(port, '127.0.0.1', () => {
  logEvent('listening');
});

const shutdown = () => {
  logEvent('shutdown');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 200).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
