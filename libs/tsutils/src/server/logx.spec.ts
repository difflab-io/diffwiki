import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetSync } from '@logtape/logtape';
import { createLibLogger } from '../logx';
import { configureStderrAndFileLogging } from './logx';

describe('given server logx helpers', () => {
  afterEach(() => {
    resetSync();
    vi.restoreAllMocks();
  });

  describe('when configuring stderr and rotating file logging', () => {
    it('then writes records only to stderr and the log file without touching stdout', async () => {
      // Arrange
      const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tsutils-logx-'));
      const logFile = path.join(tmp, 'logs', 'app.log');
      const stderrChunks: string[] = [];
      const stdoutChunks: string[] = [];
      vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
        stderrChunks.push(String(chunk));
        return true;
      });
      vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
        stdoutChunks.push(String(chunk));
        return true;
      });

      try {
        // Act
        const configured = configureStderrAndFileLogging({ root: 'diffwiki', level: 'debug', logFilePath: logFile });
        createLibLogger('diffwiki', 'cli').debug('booted', { mode: 'test' });
        resetSync();
        const fileStat = await fs.stat(logFile);

        // Assert
        expect(configured).toBe(true);
        expect(stdoutChunks).toEqual([]);
        expect(stderrChunks.join('')).toContain('DEBUG [diffwiki.cli] booted {"mode":"test"}');
        expect(fileStat.size).toBeGreaterThan(0);
      } finally {
        await fs.rm(tmp, { recursive: true, force: true });
      }
    });
  });
});
