import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'tsup';

function copyBundledSkills(): void {
  const skillsSrc = path.resolve(process.cwd(), '../../skills');
  const skillsDest = path.resolve(process.cwd(), 'dist/skills');
  if (!existsSync(skillsSrc)) return;
  mkdirSync(skillsDest, { recursive: true });
  for (const entry of readdirSync(skillsSrc, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith('dw-')) continue;
    cpSync(path.join(skillsSrc, entry.name), path.join(skillsDest, entry.name), { recursive: true });
  }
}

export default defineConfig({
  entry: ['src/bin.ts'],
  format: ['esm'],
  clean: true,
  target: 'es2022',
  banner: { js: '#!/usr/bin/env node' },
  onSuccess: async () => {
    copyBundledSkills();
  },
});
