import http from 'node:http';
import { describe, expect, it } from 'vitest';
import { findFreePort, isPortFree, waitForHttp } from './netx';

describe('given netx helpers', () => {
  it('when checking an unused TCP port, then isPortFree returns true', async () => {
    // Arrange
    const port = await findFreePort(45100);

    // Act
    const free = await isPortFree(port);

    // Assert
    expect(free).toBe(true);
  });

  it('when checking a bound TCP port, then isPortFree returns false', async () => {
    // Arrange
    const port = await findFreePort(45200);
    const server = http.createServer((_req, res) => {
      res.writeHead(200);
      res.end('ok');
    });
    await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));

    try {
      // Act
      const free = await isPortFree(port);

      // Assert
      expect(free).toBe(false);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('when finding a free port and waiting for an HTTP server, then resolves once the server listens', async () => {
    // Arrange
    const port = await findFreePort(45300);
    const server = http.createServer((_req, res) => {
      res.writeHead(200);
      res.end('ok');
    });
    await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));

    try {
      // Act
      const nextPort = await findFreePort(port);
      const ready = await waitForHttp(`http://127.0.0.1:${port}`, { timeoutMs: 2000, intervalMs: 50 });

      // Assert
      expect(nextPort).toBeGreaterThan(port);
      expect(ready).toBe(true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
