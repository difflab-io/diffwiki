#!/usr/bin/env node
// Boots the built SvelteKit adapter-node server (`dist/handler.js`).
// `handler` serves dist/client/ static assets and SSR/API routes natively.
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const portFlag = argv.indexOf('--port');
if (portFlag !== -1 && argv[portFlag + 1]) {
  process.env.PORT = argv[portFlag + 1];
}

// `diffwiki-app export …` delegates to the static exporter (no server).
if (argv[0] === 'export') {
  await import(new URL('./export.mjs', import.meta.url));
  process.exit(0);
}

const port = Number(process.env.PORT || '4321');
if (!Number.isInteger(port) || port <= 0) {
  throw new Error(`Invalid port: ${JSON.stringify(process.env.PORT)}`);
}
const hostname = process.env.HOST || '127.0.0.1';

const pkgRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const { handler } = await import(path.join(pkgRoot, 'dist', 'handler.js'));

const server = http.createServer(handler);
server.listen(port, hostname, () => {
  console.log(`diffwiki-app listening on http://${hostname}:${port}`);
});

const shutdown = () => {
  server.closeIdleConnections?.();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
