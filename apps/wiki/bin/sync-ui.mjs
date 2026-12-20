#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { cp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

async function vendorDir(monorepoSrc, vendorDest) {
  if (!existsSync(monorepoSrc)) return;
  await rm(vendorDest, { recursive: true, force: true });
  await mkdir(path.dirname(vendorDest), { recursive: true });
  await cp(monorepoSrc, vendorDest, {
    recursive: true,
    filter: (src) => !src.endsWith('.spec.ts') && !src.endsWith('.test.ts'),
  });
}

await vendorDir(path.resolve(appRoot, '../../libs/ui/src'), path.join(appRoot, 'vendor', 'ui'));
await vendorDir(path.resolve(appRoot, '../../libs/tsutils/src'), path.join(appRoot, 'vendor', 'tsutils'));
