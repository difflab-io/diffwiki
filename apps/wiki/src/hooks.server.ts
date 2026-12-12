import '$lib/logging';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Handle } from '@sveltejs/kit';
import { base } from '$app/paths';
import { env } from '$env/dynamic/private';

// api -------------------------------------------------------------------------

export const handle: Handle = async ({ event, resolve }) => {
  const exportDir = env.DIFFWIKI_EXPORT_OUT_DIR;
  if (exportDir) {
    const prefix = base ? `${base.replace(/\/+$/, '')}/` : '/';
    const dataPrefix = `${prefix}_data/`;
    const searchIndexPath = `${prefix}search-index.json`;
    const { pathname } = event.url;

    if (pathname.startsWith(dataPrefix)) {
      const rel = decodeURIComponent(pathname.slice(dataPrefix.length));
      const dataRoot = path.resolve(exportDir, '_data');
      const filePath = path.resolve(dataRoot, rel);
      if (filePath.startsWith(`${dataRoot}${path.sep}`)) {
        try {
          const body = await readFile(filePath, 'utf8');
          return new Response(body, { headers: { 'content-type': 'application/json; charset=utf-8' } });
        } catch {
          return new Response('null', { status: 404, headers: { 'content-type': 'application/json; charset=utf-8' } });
        }
      }
    }

    if (pathname === searchIndexPath) {
      try {
        const body = await readFile(path.join(exportDir, 'search-index.json'), 'utf8');
        return new Response(body, { headers: { 'content-type': 'application/json; charset=utf-8' } });
      } catch {
        return new Response('[]', { status: 404, headers: { 'content-type': 'application/json; charset=utf-8' } });
      }
    }
  }

  return resolve(event);
};
