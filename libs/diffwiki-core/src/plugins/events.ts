/**
 * Plugin lifecycle event emission.
 *
 * Fires a lifecycle event at the active search plugin -- best-effort and
 * non-blocking. diffwiki emits events on every content mutation (article
 * create/update/remove, wiki add/remove).
 *
 * @module
 */

import type { PluginEvent } from '../types';
import { listWikis } from '../wikis';
import { invokePlugin } from './host';
import { findEnabledPlugin } from './registry';

// api -------------------------------------------------------------------------

export async function emitPluginEvent(event: PluginEvent, wiki: string, relPath?: string): Promise<void> {
  try {
    const record = await findEnabledPlugin('search');
    if (!record) return;
    if (!record.capabilities?.events) return;

    const wikis = await listWikis();
    const entry = wikis.find((w) => w.slug === wiki);
    await invokePlugin(
      record.command,
      'event',
      {
        event,
        wiki: entry ? { slug: entry.slug, path: entry.path } : { slug: wiki, path: '' },
        relPath,
        wikis: wikis.map((w) => ({ slug: w.slug, path: w.path })),
      },
      { name: record.name },
    );
  } catch {
    /* swallow -- events are an optimisation, never the correctness path */
  }
}
