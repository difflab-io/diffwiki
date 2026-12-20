/**
 * Filesystem extension utilities: atomic writes, executable/path probes, and
 * SHA-256 verified file/tree copies.
 *
 * @module
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

// types -----------------------------------------------------------------------

export interface FileDigest {
  bytes: number;
  sha256: string;
}

export interface CopiedFile {
  sourcePath: string;
  targetPath: string;
  bytes: number;
  sha256: string;
}

export class ChecksumVerificationError extends Error {
  readonly mismatches: string[];

  constructor(detail: string, mismatches: string[] = []) {
    const suffix = mismatches.length > 0 ? `\n${mismatches.map((m) => `  - ${m}`).join('\n')}` : '';
    super(`${detail}${suffix}`);
    this.name = 'ChecksumVerificationError';
    this.mismatches = mismatches;
  }
}

export class TargetConflictError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = 'TargetConflictError';
  }
}

// api -------------------------------------------------------------------------

/** Write a file atomically via a sibling temp file and rename. */
export async function atomicWriteFile(targetPath: string, content: string): Promise<void> {
  const dir = path.dirname(targetPath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = path.join(
    dir,
    `.${path.basename(targetPath)}.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`,
  );
  try {
    await fs.writeFile(tmpPath, content, 'utf8');
    await fs.rename(tmpPath, targetPath);
  } catch (err) {
    await fs.rm(tmpPath, { force: true }).catch(() => undefined);
    throw err;
  }
}

/** Return true if `targetPath` exists on disk. */
export async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

/** Return true if `filePath` is an existing executable regular file. */
export async function isExecutable(filePath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) return false;
    await fs.access(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Resolve symlinks via `fs.realpath`, falling back to `path.resolve` if absent. */
export async function safeRealpath(target: string): Promise<string> {
  try {
    return await fs.realpath(target);
  } catch {
    return path.resolve(target);
  }
}

/** Compute byte length and SHA-256 hex digest for a file. */
export async function sha256File(filePath: string): Promise<FileDigest> {
  const buf = await fs.readFile(filePath);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  return { bytes: buf.byteLength, sha256 };
}

/** Copy one file without modifying the source and verify byte count + SHA-256 immediately. */
export async function copyFileVerified(sourcePath: string, targetPath: string): Promise<CopiedFile> {
  const srcHash = await sha256File(sourcePath);
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.copyFile(sourcePath, targetPath);
  const dstHash = await sha256File(targetPath);
  if (srcHash.bytes !== dstHash.bytes || srcHash.sha256 !== dstHash.sha256) {
    throw new ChecksumVerificationError(`checksum mismatch copying ${sourcePath} -> ${targetPath}`, [
      `${targetPath}: expected ${srcHash.bytes}B/${srcHash.sha256}, got ${dstHash.bytes}B/${dstHash.sha256}`,
    ]);
  }
  return { sourcePath, targetPath, bytes: srcHash.bytes, sha256: srcHash.sha256 };
}

/** Recursively copy a directory tree (including dotfiles) and record checksums for every file. */
export async function copyTreeVerified(sourceDir: string, targetDir: string): Promise<CopiedFile[]> {
  const copied: CopiedFile[] = [];
  await walkCopy(sourceDir, targetDir, copied);
  return copied;
}

/** Re-read every copied destination file and throw ChecksumVerificationError on any mismatch. */
export async function verifyCopies(
  files: readonly CopiedFile[],
): Promise<{ copiedFiles: number; verifiedChecksums: number }> {
  const mismatches: string[] = [];
  for (const entry of files) {
    try {
      const actual = await sha256File(entry.targetPath);
      if (actual.bytes !== entry.bytes || actual.sha256 !== entry.sha256) {
        mismatches.push(
          `${entry.targetPath}: expected ${entry.bytes}B/${entry.sha256}, got ${actual.bytes}B/${actual.sha256}`,
        );
      }
    } catch (err) {
      mismatches.push(`${entry.targetPath}: unreadable (${(err as Error).message})`);
    }
  }
  if (mismatches.length > 0) {
    throw new ChecksumVerificationError(`${mismatches.length} copied file(s) failed SHA-256 verification`, mismatches);
  }
  return { copiedFiles: files.length, verifiedChecksums: files.length };
}

/** Throw TargetConflictError if `targetPath` exists and is a file or non-empty directory. */
export async function assertTargetFree(targetPath: string): Promise<void> {
  try {
    const stat = await fs.stat(targetPath);
    if (stat.isDirectory()) {
      const entries = await fs.readdir(targetPath);
      if (entries.length === 0) return;
      throw new TargetConflictError(`target directory already exists and is not empty: ${targetPath}`);
    }
    throw new TargetConflictError(`target path already exists: ${targetPath}`);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return;
    throw err;
  }
}

// helpers ---------------------------------------------------------------------

async function walkCopy(sourceDir: string, targetDir: string, out: CopiedFile[]): Promise<void> {
  await fs.mkdir(targetDir, { recursive: true });
  const entries = await fs.readdir(sourceDir, { withFileTypes: true });
  for (const entry of entries) {
    const src = path.join(sourceDir, entry.name);
    const dst = path.join(targetDir, entry.name);
    if (entry.isDirectory()) {
      await walkCopy(src, dst, out);
    } else if (entry.isFile()) {
      out.push(await copyFileVerified(src, dst));
    }
  }
}
